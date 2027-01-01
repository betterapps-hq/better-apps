import { EventEmitter } from "node:events"
import { existsSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import type { DeploymentPlan } from "better-apps"
import { expect, it, vi } from "vite-plus/test"
import { deployAzure, releaseSteps } from "./deploy.js"
import { planAzure } from "./plan.js"
import { migrateAzure } from "./runtime.js"

const requirements = {
  rooms: ["presence"],
  storage: ["attachments"],
  sweep: ["attachments"],
  webhookKey: ["webhooks"],
  hostnames: ["domains"]
}
const plan = planAzure(
  { region: "australiaeast" },
  {
    project: "invoices",
    environment: "sandbox",
    database: { mode: "managed", engine: "postgres", adapter: "kysely" },
    requirements,
    features: Object.values(requirements).flat()
  }
)
function inspected(create: string[] = []): DeploymentPlan {
  return {
    ...plan,
    account: "subscription",
    resources: plan.resources.map((resource) => ({
      ...resource,
      action: create.includes(resource.key) ? "create" : "reuse"
    }))
  }
}

it("bootstraps a new group only once, migrates before serving and enables the callback before jobs", () => {
  const stages = ["publish", "migrate", "serve", "hub", "schedule"]
  expect(releaseSteps(inspected(plan.resources.map((r) => r.key)))).toEqual(["bootstrap", ...stages])
  expect(releaseSteps(inspected())).toEqual(stages)
  expect(
    releaseSteps(inspected(["sweep", "storage", "container", "rooms", "cache", "frontDoor", "endpoint", "webhookKey"]))
  ).toEqual(["storage", "webhook", "rooms", "edge", ...stages])
  expect(releaseSteps({ ...inspected(), requirements: {} })).toEqual(["publish", "migrate", "serve", "schedule"])
})

it("adds one signing key when hosting a site and keeps it through later releases", () => {
  const web = planAzure({ region: plan.region, web: "tanstack-start" }, plan)
  const key = web.resources.find((resource) => resource.key === "authKey")
  expect(key?.name).toBe("better-auth-secret")
  expect(web.resources.filter((resource) => resource.key !== "authKey")).toEqual(plan.resources)
  const existing = inspected()
  const first = { ...existing, resources: [...existing.resources, { ...key!, action: "create" as const }] }
  expect(releaseSteps(first)).toEqual(["auth", ...releaseSteps(existing)])
  expect(releaseSteps({ ...existing, resources: [...existing.resources, { ...key!, action: "reuse" }] })).toEqual(
    releaseSteps(existing)
  )
})

it("stops before writing if inspection is incomplete or a durable service is missing", () => {
  expect(() => releaseSteps(plan)).toThrow(/live Azure plan/)
  expect(() => releaseSteps(inspected(["group"]))).toThrow(/ownership/)
  for (const role of ["postgres", "password", "vault", "identity", "cache", "frontDoor", "container"]) {
    expect(() => releaseSteps(inspected([role]))).toThrow(role)
  }
  expect(() => releaseSteps({ ...inspected(), database: { mode: "external" } })).toThrow(/database resources/)
  expect(() => releaseSteps({ ...inspected(), requirements: { subdomains: ["domains"] } })).toThrow(/wildcard/)
})

const { spawn } = vi.hoisted(() => ({
  spawn: vi.fn<(command: string, args: string[], options: object) => EventEmitter>()
}))
vi.mock("node:child_process", () => ({ spawn }))

it.each([0, 1])("passes the approved plan to the driver and clears the build directory on exit %i", async (code) => {
  const plan = inspected(["storage", "container"])
  let scratch = ""
  spawn
    .mockImplementationOnce(() => {
      const child = new EventEmitter()
      queueMicrotask(() => child.emit("close", 0))
      return child
    })
    .mockImplementationOnce((command: string, args: string[]) => {
      expect(command).toBe("pwsh")
      const review = args[args.indexOf("-ReviewedPlan") + 1]
      scratch = dirname(review)
      expect(JSON.parse(readFileSync(review, "utf8"))).toEqual(plan)
      expect(args[args.indexOf("-Context") + 1]).toBe(join(scratch, "image"))
      expect(args[args.indexOf("-Steps") + 1]).toBe("storage,publish,migrate,serve,hub,schedule")
      const child = new EventEmitter()
      queueMicrotask(() => child.emit("close", code))
      return child
    })
  const result = deployAzure({ plan, configPath: "app with spaces.ts", migrations: "sql", cliPath: "bin.js" })
  const message = await result.then(
    () => "completed",
    (error: Error) => error.message
  )
  expect(message).toMatch(code === 0 ? /^completed$/ : /pwsh/)
  expect(spawn).toHaveBeenCalledWith(
    process.execPath,
    [
      expect.stringContaining("package.mjs"),
      "app with spaces.ts",
      join(scratch, "review.json"),
      join(scratch, "image"),
      "sql"
    ],
    expect.objectContaining({ shell: false, env: expect.objectContaining({ AZURE_SUBSCRIPTION_ID: plan.account }) })
  )
  expect(scratch).toBeTruthy()
  expect(existsSync(scratch)).toBe(false)
  spawn.mockClear()
})

it("skips database creation and migration for an external adapter on both releases", async () => {
  const external = planAzure({ region: plan.region }, { ...plan, database: { mode: "external" } })
  for (const action of ["create", "reuse"] as const) {
    const live: DeploymentPlan = {
      ...external,
      account: "subscription",
      resources: external.resources.map((r) => ({ ...r, action: r.mode === "external" ? "external" : action }))
    }
    expect(releaseSteps(live)).toEqual([
      ...(action === "create" ? ["bootstrap"] : []),
      "publish",
      "serve",
      "hub",
      "schedule"
    ])
    await expect(
      deployAzure({ plan: live, configPath: "app.ts", cliPath: "cli.js", migrations: "sql" })
    ).rejects.toThrow("Omit --migrations")
  }
  await expect(migrateAzure(external.database)).rejects.toThrow("external database")
  expect(spawn).not.toHaveBeenCalled()
})

it("fails closed on an unsupported reviewed engine or missing managed migrations", async () => {
  expect(() =>
    releaseSteps({ ...inspected(), database: { mode: "managed", engine: "sqlite", adapter: "drizzle" } })
  ).toThrow("supported Azure database")
  await expect(deployAzure({ plan: inspected(), configPath: "app.ts", cliPath: "cli.js" })).rejects.toThrow(
    "reviewed migrations"
  )
  expect(spawn).not.toHaveBeenCalled()
})

it("adds the first vault before signing or webhook secrets for an external database", () => {
  const external = planAzure(
    { region: plan.region, web: "tanstack-start" },
    { ...plan, database: { mode: "external" }, requirements: { webhookKey: ["webhooks"] } }
  )
  const additions = ["vault", "authKey", "webhookKey"]
  const live: DeploymentPlan = {
    ...external,
    account: "subscription",
    resources: external.resources.map((resource) => {
      if (resource.mode === "external") {
        return { ...resource, action: "external" }
      }
      return { ...resource, action: additions.includes(resource.key) ? "create" : "reuse" }
    })
  }
  expect(releaseSteps(live)).toEqual(["vault", "webhook", "auth", "publish", "serve", "schedule"])
})
