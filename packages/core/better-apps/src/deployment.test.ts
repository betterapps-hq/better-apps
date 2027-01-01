import { expect, it, vi } from "vite-plus/test"
import { memoryDatabase } from "../test/memory-database.js"
import { createBetterApps, localIdentity, type DatabaseAdapterFactory, type DeploymentProvider } from "./index.js"

function fixture() {
  const bind = vi.fn<(schema?: Record<string, unknown>) => DatabaseAdapterFactory>(() => memoryDatabase().database)
  const apply = vi.fn<NonNullable<DeploymentProvider["apply"]>>()
  const provider: DeploymentProvider = {
    name: "Test cloud",
    databases: {
      defaultEngine: "sqlite",
      engines: {
        sqlite: { defaultAdapter: "local", adapters: { local: () => memoryDatabase().database } },
        mysql: { defaultAdapter: "sql", adapters: { sql: bind } }
      }
    },
    plan: (target) => ({ ...target, provider: "Test cloud", region: "test", resources: [] }),
    binding: () => {
      throw new Error("Unexpected binding")
    },
    apply
  }
  return { options: { name: "example", features: [] as const, identity: localIdentity(), provider }, bind, apply }
}

it("selects the provider's engine and adapter defaults without constructing a driver", () => {
  const { options, bind } = fixture()
  expect(createBetterApps(options).deployment.plan("dev").database).toEqual({
    mode: "managed",
    engine: "sqlite",
    adapter: "local"
  })
  const schema = { privateTable: "must stay local" }
  const { deployment } = createBetterApps({ ...options, database: { engine: "mysql", schema } })
  const plan = deployment.plan("dev")
  expect(plan.database).toEqual({ mode: "managed", engine: "mysql", adapter: "sql" })
  expect(JSON.stringify(plan)).not.toContain("must stay local")
  expect(bind).not.toHaveBeenCalled()
  const first = deployment.config.database({ schema: {} })
  const second = deployment.config.database({ schema: {} })
  expect(first.id).toBe(second.id)
  expect(bind).toHaveBeenCalledExactlyOnceWith(schema)
})

it("passes an external adapter through and refuses a reviewed plan for a different database", async () => {
  const { options, bind, apply } = fixture()
  const { database } = memoryDatabase()
  const { deployment } = createBetterApps({ ...options, database })
  expect(deployment.config.database).toBe(database)
  const external = deployment.plan("dev")
  expect(external.database).toEqual({ mode: "external" })
  expect(bind).not.toHaveBeenCalled()
  const managed = createBetterApps(options).deployment
  const request = { configPath: "app.ts", cliPath: "cli.js", plan: external }
  await expect(managed.apply!(request)).rejects.toThrow("target changed")
  const plan = createBetterApps({ ...options, database: { engine: "mysql" } }).deployment.plan("dev")
  await expect(managed.apply!({ ...request, plan })).rejects.toThrow("target changed")
  expect(apply).not.toHaveBeenCalled()
  await deployment.apply!(request)
  expect(apply).toHaveBeenCalledExactlyOnceWith(request)
})
