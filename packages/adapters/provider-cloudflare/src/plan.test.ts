import { attachments, memoryStorage } from "@better-apps/attachments"
import { domains } from "@better-apps/domains"
import { presence } from "@better-apps/presence"
import { webhooks } from "@better-apps/webhooks"
import { createBetterApps, localIdentity } from "better-apps"
import { expect, it } from "vite-plus/test"
import { cloudflare, type CloudflareOptions } from "./index.js"

const base = {
  name: "better-invoices",
  identity: localIdentity(),
  subjects: { invoice: { getOrgId: () => null, canView: () => false } }
}
const files = attachments({ standalone: {} })
const rooms = presence({ subjects: { invoice: {} } })
const features = [files, rooms, webhooks(), domains({ custom: true, subdomains: { zone: "example.com" } })]
const preview = (options: CloudflareOptions = {}, environment = "dev") =>
  createBetterApps({ ...base, provider: cloudflare(options), features }).deployment.plan(environment)

it("plans one Worker with only D1 and event delivery for a database-only app", async () => {
  const { deployment } = createBetterApps({ ...base, provider: cloudflare(), features: [] })
  const plan = deployment.plan("dev")
  expect(plan.database).toEqual({ mode: "managed", engine: "sqlite", adapter: "kysely" })
  expect(plan.resources.map((r) => r.service)).toEqual(["Cloudflare Worker", "D1 database", "Cron Trigger"])
  expect(deployment.apply).toBeUndefined()
  await expect(deployment.inspect("dev")).rejects.toThrow("offline")
})

it("plans bindings without reading the environment, even for custom hostnames and webhooks", () => {
  const result = preview({
    bindings: () => {
      throw new Error("unexpected binding access")
    }
  })
  expect(result.resources.map((r) => r.key)).toEqual([
    "app",
    "database",
    "events",
    "sweep",
    "storage",
    "rooms",
    "webhookKey",
    "hostnames",
    "token",
    "wildcard"
  ])
  expect(result.resources.filter((r) => r.mode === "external").map((r) => r.key)).toEqual([
    "hostnames",
    "token",
    "wildcard"
  ])
  expect(
    createBetterApps({ ...base, provider: cloudflare(), features: [...features].reverse() }).deployment.plan("dev")
  ).toEqual(result)
})

it("keeps the Worker stable across feature changes and separates accounts and environments", () => {
  const accountId = "a".repeat(32)
  const original = preview({ accountId }).resources[0]
  const minimal = createBetterApps({
    ...base,
    provider: cloudflare({ accountId: accountId.toUpperCase() }),
    features: []
  })
  expect(minimal.deployment.plan("dev").resources[0]).toEqual(original)
  expect(minimal.deployment.plan("test").resources[0]).not.toEqual(original)
  expect(preview({ accountId: "b".repeat(32) }).resources[0]).not.toEqual(original)
  expect(() => preview({ accountId: "invalid" })).toThrow("account ID")
})

it("retains the cleanup trigger for app storage and leaves app databases and keys alone", () => {
  const options = {
    ...base,
    database: () => {
      throw new Error("unexpected database access")
    },
    features: [attachments({ standalone: {}, storage: memoryStorage() }), webhooks({ encryptionKey: "x".repeat(32) })]
  }
  const { resources } = createBetterApps({ ...options, provider: cloudflare() }).deployment.plan("dev")
  expect(resources.map((r) => r.key)).toEqual(["app", "database", "events", "sweep"])
  expect(resources[1]?.mode).toBe("external")
  const provider = cloudflare({ storage: { name: "unused" } })
  expect(() => createBetterApps({ ...options, provider }).deployment.plan("dev")).toThrow("Remove the R2 override")
})

it("distinguishes a managed bucket name from a bucket supplied by the app", () => {
  const bucket = (storage: NonNullable<CloudflareOptions["storage"]>) =>
    preview({ storage }).resources.find((r) => r.key === "storage")
  expect(bucket({ name: "my-files" })).toMatchObject({ name: "my-files", mode: "managed" })
  expect(bucket({ existing: { bucketName: "mine" } })).toMatchObject({ name: "mine", mode: "external" })
  expect(() => bucket({ name: "bad/name" })).toThrow("R2 bucket name")
  expect(() => bucket({ name: "mine", existing: { bucketName: "other" } } as never)).toThrow("Choose either")
})

it("rejects unsupported managed databases and missing Drizzle tables before deployment", () => {
  const plan = (database: { engine: string; adapter?: string; schema?: Record<string, unknown> }) =>
    createBetterApps({ ...base, provider: cloudflare(), features: [], database }).deployment.plan("dev")
  expect(() => plan({ engine: "postgres" })).toThrow("Cloudflare cannot provision postgres")
  expect(() => plan({ engine: "sqlite", adapter: "prisma" })).toThrow("cannot use prisma")
  expect(() => plan({ engine: "sqlite", schema: {} })).toThrow("Omit database.schema")
  expect(() => plan({ engine: "sqlite", adapter: "drizzle" })).toThrow("SQLite table btapEvent")
})
