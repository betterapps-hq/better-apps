import type { DatabaseSchema } from "@better-apps/core"
import { neon, Pool as NeonPool } from "@neondatabase/serverless"
import { drizzle as mysql } from "drizzle-orm/mysql2"
import { drizzle as http } from "drizzle-orm/neon-http"
import { drizzle as ws } from "drizzle-orm/neon-serverless"
import { drizzle as pgDriver } from "drizzle-orm/node-postgres"
import { createPool } from "mysql2/promise"
import pg from "pg"
import { sqlFixture } from "../../../tooling/adapter-test/test/sql.js"
import { makeTables } from "../../../tooling/testing/src/tables.js"
import { drizzleAdapter } from "../src/index.js"
import { neonUrl } from "./databases.js"

// Each suite owns a private namespace. Reuse its name when the suite changes models.
export function generatedServer(kind: "pg" | "http" | "ws" | "mysql") {
  const provider = kind === "mysql" ? "mysql" : "pg"
  const fixture = sqlFixture(provider)
  return async (schema: DatabaseSchema) => {
    const { tables, statements } = await makeTables(
      schema,
      provider === "pg" ? "postgres" : "mysql",
      fixture.options.schemaName
    )
    let disconnect: (() => Promise<unknown>) | undefined
    const close = async () => {
      try {
        await disconnect?.()
      } finally {
        await fixture.drop()
      }
    }
    function connect() {
      if (kind === "mysql") {
        const pool = createPool({ ...fixture.mysql, timezone: "Z" })
        disconnect = () => pool.end()
        return mysql({ client: pool, schema: tables, mode: "default" })
      }
      if (kind === "http") {
        return http({ client: neon(neonUrl) })
      }
      if (kind === "ws") {
        const pool = new NeonPool({ connectionString: neonUrl })
        disconnect = () => pool.end()
        return ws({ client: pool })
      }
      const pool = new pg.Pool({ connectionString: fixture.connectionString })
      disconnect = () => pool.end()
      return pgDriver({ client: pool })
    }
    try {
      await fixture.setup(statements.map((sql) => sql.trimEnd().replace(/;$/, "")).join(";\n"))
      const db = connect()
      return {
        open: (generateId?: () => string) => drizzleAdapter(db, { provider, schema: tables, generateId })({ schema }),
        close
      }
    } catch (error) {
      await close()
      throw error
    }
  }
}
