import { attachments, memoryStorage } from "@better-apps/attachments"
import { domains } from "@better-apps/domains"
import { presence } from "@better-apps/presence"
import { webhooks } from "@better-apps/webhooks"
import { createBetterApps, localIdentity, getFeatureTables, type DeploymentPlan } from "better-apps"
import { describe, expect, it } from "vite-plus/test"
import { azure, type AzureOptions } from "./index.js"

const identity = localIdentity()
const name = "better-invoices"
const region = "australiaeast"
const provider = azure({ region })
const files = attachments({ standalone: {} })
const rooms = presence({ subjects: { invoice: {} } })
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
      "webhookKey",
      "events",
      "sweep",
      "storage",
      "container",
      "rooms",
      "cache",
      "frontDoor",
      "endpoint"
    ])
    expect(result.requirements).toMatchObject({ storage: ["attachments"], rooms: ["presence"], hostnames: ["domains"] })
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
