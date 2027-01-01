import { attachments, memoryStorage } from "@better-apps/attachments"
import { comments } from "@better-apps/comments"
import { domains } from "@better-apps/domains"
import { localPresence, presence } from "@better-apps/presence"
import { webhooks } from "@better-apps/webhooks"
import { createBetterApps, localIdentity, type DeploymentPlan } from "better-apps"
import { pgTable, text } from "drizzle-orm/pg-core"
import { sqliteTable } from "drizzle-orm/sqlite-core"
import { expect, it } from "vite-plus/test"
import { aws, type AwsOptions } from "./index.js"

const region = "ap-southeast-2"
const provider = aws({ region })
const base = {
  name: "better-invoices",
  provider,
  identity: localIdentity(),
  subjects: { invoice: { getOrgId: () => null, canView: () => false } }
}
const threads = comments({ subjects: { invoice: { canComment: () => false } } })
const rooms = presence({ subjects: { invoice: {} } })
const files = attachments({ standalone: {} })
const features = [threads, rooms, files, domains({ custom: true }), webhooks()]
const plan = (options: Partial<AwsOptions> = {}, environment = "staging") =>
  createBetterApps({ ...base, provider: aws({ region, ...options }), features }).deployment.plan(environment)
const keys = (target: DeploymentPlan) => target.resources.map((resource) => resource.key)
const bucket = (options?: Partial<AwsOptions>) => plan(options).resources.find((r) => r.key === "storage")!

it("plans the comments app offline without opening database or cloud connections", async () => {
  const { deployment, db } = createBetterApps({ ...base, features: [threads] })
  const original = deployment.plan("staging")
  expect(original.database).toEqual({ mode: "managed", engine: "postgres", adapter: "kysely" })
  expect(keys(original)).toEqual([
    "stack",
    "release",
    "network",
    "registry",
    "logs",
    "execution",
    "identity",
    "cluster",
    "app",
    "origin",
    "edge",
    "postgres",
    "database",
    "password",
    "adminPassword",
    "migrator",
    "migrate",
    "scheduler",
    "events"
  ])
  expect(original.resources).toContainEqual(
    expect.objectContaining({ key: "postgres", service: "Amazon RDS for PostgreSQL" })
  )
  expect(original.resources.every((r) => r.mode === "managed" && !r.action)).toBe(true)
  expect(deployment.apply).toBeTypeOf("function")
  expect(() => provider.binding("storage")).toThrow("BETTER_APPS_BUCKET")
  await expect(db.findMany({ model: "comments.thread" })).rejects.toThrow("BETTER_APPS_PG_HOST")
})

it("adds each service once without changing shared names or depending on feature order", () => {
  const minimal = createBetterApps({ ...base, features: [threads] }).deployment.plan("staging")
  const all = plan()
  expect(all.resources).toEqual(expect.arrayContaining([...minimal.resources]))
  expect(keys(all).filter((key) => !keys(minimal).includes(key))).toEqual([
    "webhookKey",
    "sweep",
    "storage",
    "rooms",
    "roomNamespace",
    "cacheKey",
    "cache",
    "hostnames",
    "certificates"
  ])
  expect(all.requirements).toMatchObject({ rooms: ["presence"], sweep: ["attachments"], hostnames: ["domains"] })
  expect(createBetterApps({ ...base, features: [...features].reverse() }).deployment.plan("staging")).toEqual(all)
  expect(plan()).toEqual(all)
})

it("adds an AppSync Events API, its channel namespace and shared state only for managed presence", () => {
  const without = createBetterApps({ ...base, features: [] }).deployment.plan("dev")
  const withRooms = createBetterApps({ ...base, features: [rooms] }).deployment.plan("dev")
  const added = withRooms.resources.filter(({ key }) => !keys(without).includes(key))
  expect(added).toMatchObject([
    { key: "rooms", service: "AWS AppSync Events API" },
    { key: "roomNamespace", service: "AppSync channel namespace", name: "presence" },
    { key: "cacheKey", service: "Secrets Manager secret" },
    { key: "cache", service: "ElastiCache Serverless for Valkey" }
  ])
  const supplied = presence({ subjects: { invoice: {} }, adapter: localPresence() })
  const external = createBetterApps({ ...base, features: [supplied] }).deployment.plan("dev")
  expect(external.resources).toEqual(without.resources)
})

it("keeps presence independent of the app database and honors explicit storage and webhook keys", () => {
  const result = createBetterApps({
    ...base,
    provider: aws({ region, web: "tanstack-start" }),
    database: () => {
      throw new Error("unexpected database access")
    },
    features: [
      rooms,
      attachments({ standalone: {}, storage: memoryStorage() }),
      webhooks({ encryptionKey: "x".repeat(32) })
    ]
  }).deployment.plan("staging")
  expect(result.database).toEqual({ mode: "external" })
  expect(result.resources.find((r) => r.key === "database")?.mode).toBe("external")
  expect(keys(result)).toEqual([
    "stack",
    "release",
    "network",
    "registry",
    "logs",
    "execution",
    "identity",
    "cluster",
    "app",
    "origin",
    "edge",
    "database",
    "authKey",
    "scheduler",
    "events",
    "sweep",
    "rooms",
    "roomNamespace",
    "cacheKey",
    "cache"
  ])
  expect(JSON.stringify(result)).not.toContain("x".repeat(32))
})

it("distinguishes organization subdomains from custom hostnames", () => {
  const result = createBetterApps({
    ...base,
    features: [domains({ subdomains: { zone: "example.org" } })]
  }).deployment.plan("dev")
  expect(keys(result)).not.toContain("hostnames")
  expect(keys(result)).not.toContain("certificates")
  expect(result.resources.find((r) => r.key === "wildcard")?.mode).toBe("external")
})

it("scopes names to account, region and environment and shortens long names without losing uniqueness", () => {
  const original = bucket()
  expect(bucket({ region: "us-east-1" })).not.toEqual(original)
  expect(bucket({ accountId: "123456789012" })).not.toEqual(original)
  expect(plan({}, "production").resources).not.toContainEqual(original)
  const long = (last: string) =>
    createBetterApps({ ...base, name: "internal-" + "a".repeat(53) + last, features }).deployment.plan("production")
      .resources
  const resources = long("a")
  expect(resources.find((r) => r.key === "origin")?.name).toMatch(/^ba-[a-z0-9-]{1,29}$/)
  expect(resources.find((r) => r.key === "storage")?.name).toHaveLength(63)
  expect(long("b")).not.toContainEqual(resources.find((r) => r.key === "storage"))
  expect(() => plan({ region: "ap/southeast" })).toThrow("region code")
  expect(() => plan({ accountId: "123" })).toThrow("12 digits")
})

it("plans named and existing S3 buckets only when attachments require storage", () => {
  expect(bucket({ storage: { name: "my-files" } })).toMatchObject({ name: "my-files", mode: "managed" })
  expect(bucket({ storage: { existing: { bucketName: "my.files" } } })).toMatchObject({
    name: "my.files",
    mode: "external"
  })
  const unused = aws({ region, storage: { name: "my-files" } })
  expect(() => createBetterApps({ ...base, provider: unused, features: [] }).deployment.plan("dev")).toThrow(
    "Remove the S3 override"
  )
  expect(() => bucket({ storage: { name: "new", existing: { bucketName: "mine" } } as never })).toThrow("Choose either")
})

it.each(["ab", "BadName", "bad..name", "10.1.2.3", "sthree-files", "files--x-s3", "a".repeat(64)])(
  "rejects the S3 name %s",
  (name) => {
    expect(() => bucket({ storage: { name } })).toThrow("bucket name")
  }
)

it("generates with Drizzle offline and checks the schema before planning RDS", () => {
  const app = (schema?: Record<string, unknown>) =>
    createBetterApps({
      ...base,
      features: [],
      database: { engine: "postgres", adapter: "drizzle", ...(schema ? { schema } : {}) }
    }).deployment
  expect(app().config.database({ schema: {} }).id).toBe("drizzle")
  expect(() => app().plan("dev")).toThrow("better-apps generate")
  expect(() => app({ btapEvent: sqliteTable("events", {}) }).plan("dev")).toThrow("PostgreSQL table btapEvent")
  const selected = app({ btapEvent: pgTable("btap_event", { id: text("id") }) }).plan("dev")
  expect(selected.database).toEqual({ mode: "managed", engine: "postgres", adapter: "drizzle" })
  expect(selected.resources).toEqual(createBetterApps({ ...base, features: [] }).deployment.plan("dev").resources)
})

it("rejects unsupported database selections before any cloud lookup", () => {
  const select = (database: { engine: string; adapter?: string; schema?: Record<string, unknown> }) =>
    createBetterApps({ ...base, database, features: [] }).deployment.plan("dev")
  expect(() => select({ engine: "sqlite" })).toThrow("AWS cannot provision sqlite")
  expect(() => select({ engine: "postgres", adapter: "prisma" })).toThrow("cannot use prisma")
  expect(() => select({ engine: "postgres", schema: {} })).toThrow("Omit database.schema")
})
