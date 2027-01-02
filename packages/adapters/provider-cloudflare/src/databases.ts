import { drizzleAdapter } from "@better-apps/database-drizzle"
import { d1Adapter } from "@better-apps/database-kysely"
import type { DatabaseCapabilities } from "better-apps"
import { is } from "drizzle-orm"
import { drizzle } from "drizzle-orm/d1"
import { SQLiteTable } from "drizzle-orm/sqlite-core"
import { drizzle as sqliteProxy } from "drizzle-orm/sqlite-proxy"
import type { CloudflareOptions } from "./index.js"

function missingDatabase(): never {
  throw new Error("Set the DB binding on the Cloudflare Worker to use D1.")
}

export function databases(bindings: CloudflareOptions["bindings"]): DatabaseCapabilities {
  return {
    defaultEngine: "sqlite",
    engines: {
      sqlite: {
        defaultAdapter: "kysely",
        validate({ adapter, schema }, tables) {
          if (adapter === "drizzle") {
            const missing = Object.values(tables).find(({ modelName }) => !is(schema?.[modelName], SQLiteTable))
            if (missing) {
              throw new Error(
                `The Drizzle schema needs the SQLite table ${missing.modelName}. Run better-apps generate and pass the generated tables as database.schema.`
              )
            }
          } else if (schema) {
            throw new Error("Omit database.schema when using Kysely.")
          }
        },
        adapters: {
          // Schema generation runs in Node without a Worker. Only queries require a D1 binding.
          kysely() {
            return d1Adapter(bindings?.().DB ?? { prepare: missingDatabase, batch: missingDatabase })
          },
          drizzle(schema) {
            const db = bindings?.().DB
            return drizzleAdapter(db ? drizzle(db) : sqliteProxy(missingDatabase), { provider: "sqlite", schema })
          }
        }
      }
    }
  }
}
