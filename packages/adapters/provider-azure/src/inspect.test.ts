import { afterEach, expect, it, vi } from "vite-plus/test"
import { azureParameters, inspectAzure, readMetadata } from "./inspect.js"
import { planAzure } from "./plan.js"

const subscription = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
const plan = planAzure(
  { region: "eastus" },
  {
    project: "invoices",
    environment: "dev",
    features: ["attachments"],
    requirements: { storage: ["attachments"] },
    database: { mode: "managed", engine: "postgres", adapter: "kysely" }
  }
)
const { tags, names } = azureParameters(plan)
afterEach(() => vi.unstubAllEnvs())

it("predicts creation in a missing group and reuse from the same deployment records on another machine", async () => {
  vi.stubEnv("AZURE_SUBSCRIPTION_ID", subscription)
  const first = await inspectAzure(plan, undefined, async () => null)
  expect(first.resources.every((r) => r.action === "create")).toBe(true)
  const second = await inspectAzure(plan, subscription, async (id) => ({
    id,
    tags,
    properties: { provisioningState: "Succeeded" },
    location: "eastus"
  }))
  expect(second.resources.every((r) => r.action === "reuse")).toBe(true)
  expect(azureParameters(second)).toEqual(azureParameters(first))
})
it("recognizes the Container Apps display name for the configured Azure location", async () => {
  vi.stubEnv("AZURE_SUBSCRIPTION_ID", subscription)
  const checked = await inspectAzure({ ...plan, region: "australiaeast" }, subscription, async (id) => ({
    id,
    tags,
    location: id.endsWith("/" + names.environment) ? "Australia East" : "australiaeast"
  }))
  expect(checked.resources.every((r) => r.action === "reuse")).toBe(true)
})

it("blocks an unowned database, disappeared secrets, altered names and location drift", async () => {
  vi.stubEnv("AZURE_SUBSCRIPTION_ID", subscription)
  const checked = await inspectAzure(plan, subscription, async (id) => {
    if (id.endsWith("/" + names.postgres)) {
      return { id }
    }
    if (id.endsWith("/" + names.password)) {
      return null
    }
    if (id.endsWith("/" + names.identity)) {
      return { id, tags, location: "westus" }
    }
    if (id.endsWith("/" + names.registry)) {
      return { id, tags, properties: { provisioningState: "Failed" } }
    }
    return { id, tags: { ...tags, "better-apps-container": "different" }, location: "eastus" }
  })
  expect(checked.resources.filter((r) => r.action === "blocked").map((r) => r.key)).toEqual([
    "identity",
    "registry",
    "postgres",
    "password",
    "container"
  ])
  expect(() => azureParameters(checked)).toThrow("conflicts")
  const foreign = await inspectAzure(plan, subscription, async (id) => ({ id, location: "eastus" }))
  expect(foreign.resources.every((r) => r.action === "blocked")).toBe(true)
})
it("never includes external storage in the managed names or mistakes missing authorization for a fresh group", async () => {
  vi.stubEnv("AZURE_SUBSCRIPTION_ID", undefined)
  await expect(inspectAzure(plan)).rejects.toThrow("AZURE_SUBSCRIPTION_ID")
  vi.stubEnv("AZURE_SUBSCRIPTION_ID", subscription)
  await expect(inspectAzure(plan, "bbbbbbbb-aaaa-aaaa-aaaa-aaaaaaaaaaaa")).rejects.toThrow("differs")
  await expect(
    inspectAzure(plan, subscription, async () => {
      throw new Error("access denied")
    })
  ).rejects.toThrow("access denied")
  const external = planAzure(
    { region: "eastus", storage: { existing: { accountName: "external", containerName: "docs" } } },
    plan
  )
  const params = azureParameters(await inspectAzure(external, subscription, async () => null))
  expect(params.external).toEqual({ storage: "external", container: "docs" })
  expect(params.names).not.toHaveProperty("storage")
  expect(params.tags).not.toHaveProperty("better-apps-container")
})

it("waits for the Redis database even after the cluster is provisioned", async () => {
  vi.stubEnv("AZURE_SUBSCRIPTION_ID", subscription)
  const target = planAzure(
    { region: "eastus" },
    { ...plan, features: ["presence"], requirements: { rooms: ["presence"] } }
  )
  const { tags } = azureParameters(target)
  async function check(state?: string) {
    const current = await inspectAzure(target, subscription, async (id) => {
      if (id.endsWith("/databases/default")) {
        return state ? { id, properties: { provisioningState: "Succeeded", resourceState: state } } : null
      }
      return { id, tags, location: "eastus", properties: { provisioningState: "Succeeded" } }
    })
    return current.resources.find((resource) => resource.key === "cache")?.action
  }
  expect(await check()).toBe("blocked")
  expect(await check("Creating")).toBe("blocked")
  expect(await check("Running")).toBe("reuse")
})

it("retries interrupted reads and honors Azure throttling without retrying a denial", async () => {
  const wait = vi.fn<(ms: number) => Promise<void>>(async () => undefined)
  const get = vi
    .fn<() => Promise<Response>>()
    .mockRejectedValueOnce(new TypeError("fetch failed"))
    .mockResolvedValueOnce(new Response(null, { status: 429, headers: { "retry-after": "4" } }))
    .mockResolvedValueOnce(new Response(null, { status: 200 }))
  expect((await readMetadata("/group", get, wait)).status).toBe(200)
  expect(wait.mock.calls).toEqual([[1000], [4000]])
  const denied = vi.fn<() => Promise<Response>>(async () => new Response(null, { status: 403 }))
  expect((await readMetadata("/group", denied, wait)).status).toBe(403)
  expect(denied).toHaveBeenCalledTimes(1)
  const timeout = vi.fn<() => Promise<Response>>().mockRejectedValue(new DOMException("Timed out", "TimeoutError"))
  await expect(readMetadata("/group", timeout, wait)).rejects.toThrow("/group")
  expect(timeout).toHaveBeenCalledTimes(3)
})

it("blocks an ownership change on an existing group, including groups tagged before explicit database modes", async () => {
  vi.stubEnv("AZURE_SUBSCRIPTION_ID", subscription)
  const external = planAzure({ region: "eastus" }, { ...plan, database: { mode: "external" } })
  for (const [target, recorded] of [
    [external, { "better-apps-owner": tags["better-apps-owner"], "better-apps-postgres": names.postgres }],
    [plan, azureParameters(external).tags]
  ] as const) {
    const checked = await inspectAzure(target, subscription, async (id) => ({ id, tags: recorded, location: "eastus" }))
    expect(checked.resources.find((r) => r.key === "database")).toMatchObject({
      action: "blocked",
      reason: expect.stringContaining("database owner")
    })
  }
})
