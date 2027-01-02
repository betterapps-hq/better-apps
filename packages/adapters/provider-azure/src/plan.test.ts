import { attachments, memoryStorage } from "@better-apps/attachments"
import { collaboration } from "@better-apps/collaboration"
import { domains } from "@better-apps/domains"
import { webhooks } from "@better-apps/webhooks"
import { createBetterApps, localIdentity, getFeatureTables, type DeploymentPlan } from "better-apps"
import { pgTable, text } from "drizzle-orm/pg-core"
import { describe, expect, it } from "vite-plus/test"
import { azure, type AzureOptions } from "./index"

const identity = localIdentity()
const name = "better-invoices"
const region = "australiaeast"
const provider = azure({ region })
const files = attachments({ standalone: {} })
const rooms = collaboration({ subjects: { invoice: { presence: true } } })
const managed = [files, rooms, webhooks(), domains({ custom: true })] as const
const keys = (plan: DeploymentPlan) => plan.resources.map((resource) => resource.key)
const base = { name, identity, provider, subjects: { invoice: { getOrgId: () => null, canView: () => false } } }
const plan = (options: AzureOptions) =>
  createBetterApps({ ...base, provider: azure(options), features: [files] }).deployment.plan("production")

describe("offline deployment", () => {
  it("rejects undeclared subjects, invalid environments and duplicate features before binding", () => {
    expect(() => createBetterApps({ name, identity, provider, features: [rooms] })).toThrow("nothing declares")
    expect(() => createBetterApps({ ...base, features: [files, files] })).toThrow("more than once")
    expect(() => createBetterApps({ ...base, features: [files] }).deployment.plan("bad/name")).toThrow("environment")
  })
  it("plans full app resources once and exposes feature schemas before any runtime bindings", () => {
    const { deployment } = createBetterApps({ ...base, features: managed })
    const result = deployment.plan("staging")
    expect(keys(result)).toEqual([
      "group",
      "identity",
      "registry",
      "logs",
      "network",
      "environment",
      "app",
      "postgres",
      "database",
      "migrator",
      "migrate",
      "dns",
      "vault",
      "password",
      "adminPassword",
      "authKey",
      "webhookKey",
      "events",
      "sweep",
      "storage",
      "container",
      "frontDoor",
      "endpoint"
    ])
    expect(result.requirements).toMatchObject({
      storage: ["attachments"],
      rooms: ["collaboration"],
      hostnames: ["domains"]
    })
    expect(Object.keys(getFeatureTables(deployment.config.features))).toContain("attachments.file")
    expect(createBetterApps({ ...base, features: [...managed].reverse() }).deployment.plan("staging")).toEqual(result)
  })
  it("does not provision optional services for comments or explicit adapters", () => {
    const custom = createBetterApps({
      ...base,
      database: () => {
        throw new Error("must not connect")
      },
      features: [attachments({ standalone: {}, storage: memoryStorage() }), webhooks({ encryptionKey: "x".repeat(32) })]
    })
    const result = custom.deployment.plan("dev")
    expect(keys(result)).toEqual([
      "group",
      "identity",
      "registry",
      "logs",
      "network",
      "environment",
      "app",
      "database",
      "events",
      "sweep"
    ])
    expect(JSON.stringify(result)).not.toContain("x".repeat(32))
    expect(result.resources.find((r) => r.key === "database")?.mode).toBe("external")
  })
  it("reuses physical names across changes and separates environments and subscriptions", () => {
    const app = createBetterApps({ ...base, features: [files] }).deployment
    const first = app.plan("production")
    for (let n = 0; n < 100; n++) {
      expect(app.plan("production")).toEqual(first)
    }
    expect(createBetterApps({ ...base, features: managed }).deployment.plan("production").resources).toEqual(
      expect.arrayContaining([...first.resources])
    )
    const account = (p: DeploymentPlan) => p.resources.find((r) => r.key === "storage")!.name
    expect(account(first)).toMatch(/^[a-z0-9]{3,24}$/)
    expect(account(app.plan("staging"))).not.toBe(account(first))
    expect(account(plan({ region, subscriptionId: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee" }))).not.toBe(account(first))
    const long = (end: string) =>
      createBetterApps({ ...base, name: "a".repeat(62) + end, features: [files] }).deployment.plan("production")
    expect(account(long("a"))).not.toBe(account(long("b")))
  })
  it("distinguishes naming from referencing storage", () => {
    expect(plan({ region, storage: { name: "customstorage" } }).resources).toContainEqual(
      expect.objectContaining({ name: "customstorage", mode: "managed" })
    )
    const result = plan({
      region,
      storage: { existing: { accountName: "externalstorage", containerName: "invoices" } }
    })
    expect(result.resources.filter((r) => r.mode === "external").map((r) => r.name)).toEqual([
      "externalstorage",
      "invoices"
    ])
    expect(() => plan({ region, storage: { name: "illegal-name" } })).toThrow("storage account")
    expect(() => plan({ region, storage: { containerName: "bad--container" } })).toThrow("container")
    expect(() => plan({ region: "Australia East" })).toThrow("region")
    expect(() =>
      createBetterApps({
        ...base,
        provider: azure({ region, storage: { name: "extra" } }),
        features: []
      }).deployment.plan("prod")
    ).toThrow("override")
  })
})

it("keeps the managed PostgreSQL resources stable across adapter choices", () => {
  const options = { ...base, features: [files] }
  const defaultApp = createBetterApps(options)
  const schema = Object.fromEntries(
    Object.values(getFeatureTables(defaultApp.deployment.config.features)).map(({ modelName }) => [
      modelName,
      pgTable(modelName, { id: text("id") })
    ])
  )
  const selected = createBetterApps({ ...options, database: { engine: "postgres", adapter: "drizzle", schema } })
  const original = defaultApp.deployment.plan("sandbox")
  expect(original.database).toEqual({ mode: "managed", engine: "postgres", adapter: "kysely" })
  const plan = selected.deployment.plan("sandbox")
  expect(plan.resources).toEqual(original.resources)
  expect(plan.database).toEqual({ mode: "managed", engine: "postgres", adapter: "drizzle" })
  expect(selected.deployment.config.database({ schema: {} }).id).toBe("drizzle")
  expect(defaultApp.deployment.config.database({ schema: {} }).id).toBe("kysely")
})

it("allows Drizzle generation before planning and requires the generated tables for deployment", () => {
  const { deployment } = createBetterApps({
    ...base,
    features: [files],
    database: { engine: "postgres", adapter: "drizzle" }
  })
  expect(deployment.config.database({ schema: {} }).id).toBe("drizzle")
  expect(() => deployment.plan("dev")).toThrow("better-apps generate")
})

it.each(["sqlite", "mysql", "mssql", "mongodb", "constructor"])(
  "rejects managed %s before contacting Azure",
  (engine) => {
    expect(() => createBetterApps({ ...base, database: { engine }, features: [] }).deployment.plan("dev")).toThrow(
      `Azure cannot provision ${engine}`
    )
  }
)
it.each(["prisma", "toString"])("rejects the unsupported adapter %s without falling back to Kysely", (adapter) => {
  expect(() =>
    createBetterApps({ ...base, database: { engine: "postgres", adapter }, features: [] }).deployment.plan("dev")
  ).toThrow(`Azure cannot use ${adapter}`)
})

it("requires managed PostgreSQL for the bundled room server but allows a site with an external database", () => {
  const { deployment } = createBetterApps({
    ...base,
    provider: azure({ region, web: "tanstack-start" }),
    database: () => {
      throw new Error("unexpected database access")
    },
    features: []
  })
  expect(() =>
    createBetterApps({
      ...base,
      features: [rooms],
      database: () => {
        throw new Error("offline")
      }
    }).deployment.plan("dev")
  ).toThrow("managed PostgreSQL")
  const result = deployment.plan("dev")
  expect(result.database).toEqual({ mode: "external" })
  expect(keys(result)).toEqual([
    "group",
    "identity",
    "registry",
    "logs",
    "network",
    "environment",
    "app",
    "database",
    "vault",
    "authKey",
    "events"
  ])
})

it("preserves deployed Azure names when providers share the naming helper", () => {
  const { resources } = createBetterApps({ ...base, features: managed }).deployment.plan("staging")
  expect(Object.fromEntries(resources.map(({ key, name }) => [key, name]))).toMatchObject({
    group: "better-invoices-staging-rg-ff4b8d5954",
    app: "better-invoices-s-app-975ee8f47a",
    postgres: "better-invoices-staging-pg-143e5bba2e",
    storage: "betterinvoicstb19a397ab8"
  })
})
