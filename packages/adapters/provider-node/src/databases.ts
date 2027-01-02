import { drizzleAdapter } from "@better-apps/database-drizzle"
import { kyselyAdapter } from "@better-apps/database-kysely"
import type { DatabaseCapabilities } from "better-apps"
import { is } from "drizzle-orm"
import { drizzle } from "drizzle-orm/node-postgres"
import { PgTable } from "drizzle-orm/pg-core"
import { Kysely, PostgresDialect } from "kysely"
import { Client, Pool } from "pg"
import { connection, required } from "./environment.js"
import { migrate, migrationFiles } from "./migrations.js"

function postgresPool() {
  const pool = new Pool({ ...connection(), max: 5, allowExitOnIdle: true })
  pool.on("error", () => console.error("The app lost an idle PostgreSQL connection."))
  return pool
}

export const postgres: DatabaseCapabilities["engines"][string] & {
  migrationFiles: typeof migrationFiles
  migrate(): Promise<void>
} = {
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
