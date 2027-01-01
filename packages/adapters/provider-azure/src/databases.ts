import { drizzleAdapter } from "@better-apps/database-drizzle"
import { kyselyAdapter } from "@better-apps/database-kysely"
import type { DatabaseCapabilities, PlannedDatabase } from "better-apps"
import { is } from "drizzle-orm"
import { drizzle } from "drizzle-orm/node-postgres"
import { PgTable } from "drizzle-orm/pg-core"
import { Kysely, PostgresDialect } from "kysely"
import { Client, Pool } from "pg"
import { connection, required } from "./environment.js"
import { migrate, migrationFiles } from "./migrations.js"

type Resources = {
  add(key: string, service: string, name: string, purpose: string): void
  name(role: string, max?: number): string
}

function postgresPool() {
  const pool = new Pool({ ...connection(), max: 5, allowExitOnIdle: true })
  pool.on("error", () => console.error("The Azure app lost an idle PostgreSQL connection."))
  return pool
}

const postgres: AzureEngine = {
  defaultAdapter: "kysely",
  validate({ adapter, schema }, tables) {
    if (adapter === "drizzle") {
      const missing = Object.values(tables).find(({ modelName }) => !is(schema?.[modelName], PgTable))
      if (missing) {
        throw new Error(
          `The Drizzle schema needs the PostgreSQL table ${missing.modelName}. Run better-apps generate and pass the generated tables as database.schema.`
        )
      }
    } else if (schema) {
      throw new Error("Omit database.schema when using Kysely.")
    }
  },
  adapters: {
    kysely() {
      const dialect = new PostgresDialect({ pool: async () => postgresPool() })
      return kyselyAdapter(new Kysely({ dialect }), { provider: "pg" })
    },
    drizzle(schema?: Record<string, unknown>) {
      // Generation only needs the adapter's dialect. Never fall back to local pg defaults.
      const db = process.env.BETTER_APPS_PG_HOST ? drizzle(postgresPool()) : drizzle.mock()
      return drizzleAdapter(db, { provider: "pg", schema })
    }
  },
  resources({ add, name }: Resources) {
    add("postgres", "PostgreSQL Flexible Server", name("pg"), "Store application records and pending events")
    add("database", "PostgreSQL database", "betterapps", "Share tables across enabled features")
    add("migrator", "Managed identity", name("migrate-id"), "Keep migration credentials separate from the app")
    add("migrate", "Container Apps job", name("migrate", 32), "Apply reviewed SQL before a rollout")
    add(
      "dns",
      "Private DNS zone",
      name("db") + ".postgres.database.azure.com",
      "Resolve the private PostgreSQL endpoint"
    )
  },
  secrets({ add }: Resources) {
    add("password", "Key Vault secret", "postgres-password", "Authenticate database connections")
    add("adminPassword", "Key Vault secret", "postgres-admin", "Authenticate the migration job")
  },
  migrationFiles,
  async migrate() {
    const client = new Client(connection())
    await client.connect()
    try {
      await migrate(client, "migrations", required("BETTER_APPS_RUNTIME_PASSWORD"))
    } finally {
      await client.end()
    }
  }
}

type AzureEngine = DatabaseCapabilities["engines"][string] & {
  resources(target: Resources): void
  secrets(target: Resources): void
  migrationFiles(directory: string): Promise<string[]>
  migrate(): Promise<void>
}
const engines: Record<string, AzureEngine> = { postgres }
export const databases: DatabaseCapabilities = { defaultEngine: "postgres", engines }

/** Use the reviewed engine at every stage, including packaging and the isolated migration job. */
export function managedEngine(database: PlannedDatabase) {
  if (database.mode === "external") {
    return
  }
  const engine = engines[database.engine]
  if (
    database.mode !== "managed" ||
    !Object.hasOwn(engines, database.engine) ||
    !engine ||
    !Object.hasOwn(engine.adapters, database.adapter)
  ) {
    throw new Error("Choose a supported Azure database and adapter, then review the plan again.")
  }
  return engine
}
