import { afterEach, expect, it, vi } from "vite-plus/test"
import { postgres } from "./databases.js"
import { connection } from "./environment.js"
import { migratePostgres, runNode, type Workload } from "./runtime.js"

afterEach(() => vi.unstubAllEnvs())
it("uses the selected dialect offline and requires explicit runtime credentials", async () => {
  vi.stubEnv("BETTER_APPS_PG_HOST", undefined)
  expect(postgres.adapters.drizzle()({ schema: {} }).id).toBe("drizzle")
  expect(postgres.adapters.kysely()({ schema: {} }).id).toBe("kysely")
  expect(() =>
    postgres.validate!({ engine: "postgres", adapter: "drizzle" }, { item: { modelName: "items", fields: {} } })
  ).toThrow("PostgreSQL table items")
  expect(() => postgres.validate!({ engine: "postgres", adapter: "kysely", schema: {} }, {})).toThrow("Omit")
  await expect(migratePostgres({ mode: "managed", engine: "postgres", adapter: "kysely" })).rejects.toThrow(
    "BETTER_APPS_PG_HOST"
  )
  await expect(migratePostgres({ mode: "managed", engine: "postgres", adapter: "other" })).rejects.toThrow("supported")
  await expect(migratePostgres({ mode: "external" })).rejects.toThrow("external")
  vi.stubEnv("BETTER_APPS_PG_HOST", "db.example.org")
  vi.stubEnv("BETTER_APPS_PG_USER", "btap_runtime")
  vi.stubEnv("BETTER_APPS_PG_PASSWORD", "example")
  expect(connection()).toMatchObject({ ssl: { rejectUnauthorized: true }, database: "betterapps" })
  expect(postgres.adapters.drizzle()({ schema: {} }).id).toBe("drizzle")
  vi.stubEnv("BETTER_APPS_PG_HOST", "127.0.0.1")
  expect(connection().ssl).toBe(false)
})
it("fails readiness for missing schema and runs jobs without opening a port", async () => {
  vi.stubEnv("BETTER_APPS_ORIGIN", "https://example.org")
  const deliverEvents = vi.fn<() => Promise<{ failed: number }>>(async () => ({ failed: 0 }))
  const app = {
    api: {},
    deliverEvents,
    deployment: { config: { features: [], database: () => ({ verifySchema: async () => ["missing"] }) } }
  } as unknown as Workload
  await expect(runNode(app, "serve")).rejects.toThrow("schema")
  await expect(runNode(app, "invalid")).rejects.toThrow("Choose")
  await runNode(app, "events")
  expect(deliverEvents).toHaveBeenCalledOnce()
})
