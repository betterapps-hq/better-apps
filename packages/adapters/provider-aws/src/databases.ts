import { drizzleAdapter } from "@better-apps/database-drizzle"
import { kyselyAdapter } from "@better-apps/database-kysely"
import type { DatabaseCapabilities } from "better-apps"
import { is } from "drizzle-orm"
import { PgTable } from "drizzle-orm/pg-core"
import { drizzle } from "drizzle-orm/pg-proxy"
import { Kysely, PostgresDialect } from "kysely"

export function offline(): never {
  throw new Error("The AWS provider supports offline plans and schema generation only.")
}

// Both generators use adapter metadata. A query must never fall through to local PostgreSQL credentials.
export const databases: DatabaseCapabilities = {
  defaultEngine: "postgres",
  engines: {
    postgres: {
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
          const dialect = new PostgresDialect({ pool: offline })
          return kyselyAdapter(new Kysely({ dialect }), { provider: "pg" })
        },
        drizzle(schema) {
          return drizzleAdapter(drizzle(offline), { provider: "pg", schema })
        }
      }
    }
  }
}
