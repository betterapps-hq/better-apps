import { neon, Pool as NeonPool } from "@neondatabase/serverless"
import { drizzle as d1 } from "drizzle-orm/d1"
import { drizzle as durable } from "drizzle-orm/durable-sqlite"
import { drizzle as mysql } from "drizzle-orm/mysql2"
import { drizzle as http } from "drizzle-orm/neon-http"
import { drizzle as ws } from "drizzle-orm/neon-serverless"
import { drizzle as pgDriver } from "drizzle-orm/node-postgres"
import { drizzle as proxy } from "drizzle-orm/sqlite-proxy"
import { createPool } from "mysql2/promise"
import pg from "pg"
import { it, describe, expect } from "vite-plus/test"
import { fullRun, measureFeatures } from "../../../tooling/adapter-test/test/feature-performance.js"
import { featureSchema as schema } from "../../../tooling/adapter-test/test/feature-seeds.js"
import { sqlFixture } from "../../../tooling/adapter-test/test/sql.js"
import { makeTables } from "../../../tooling/testing/src/tables.js"
import { open, openD1, closeD1, neonUrl } from "../test/databases.js"
import { drizzleAdapter } from "./index.js"

const expected = { models: 36, rows: 255048 }

describe.runIf(fullRun)("full feature workload", () => {
  it("drizzle-d1", async () => {
    const { tables, statements } = await makeTables(schema, "sqlite")
    try {
      const db = d1(await openD1(statements))
      const adapter = drizzleAdapter(db, { provider: "sqlite", schema: tables })({ schema })
      expect(await measureFeatures(adapter, "drizzle-d1")).toMatchObject(expected)
    } finally {
      await closeD1()
    }
  }, 600000)
  for (const kind of ["sqlite", "transaction", "sync"] as const) {
    it(
      "drizzle-" + kind,
      async () => {
        const { tables, statements } = await makeTables(schema, "sqlite")
        const options = { provider: "sqlite", schema: tables } as const
        const { sqlite, storage, query, atomic } = open(undefined, statements)
        try {
          const db =
            kind === "sync"
              ? durable(storage)
              : proxy(
                  async (sql, params, method) => query(sql, params, method),
                  (queries) => atomic(() => queries.map(({ sql, params, method }) => query(sql, params, method)))
                )
          expect(
            await measureFeatures(
              drizzleAdapter(db, { ...options, batch: kind !== "transaction" })({ schema }),
              "drizzle-" + kind
            )
          ).toMatchObject(expected)
        } finally {
          sqlite.close()
        }
      },
      600000
    )
  }
  for (const kind of ["pg", "http", "ws", "mysql"] as const) {
    it(
      "drizzle-" + kind,
      async () => {
        const provider = kind === "mysql" ? "mysql" : "pg"
        const fixture = sqlFixture(provider)
        const { tables, statements } = await makeTables(
          schema,
          provider === "pg" ? "postgres" : "mysql",
          fixture.options.schemaName
        )
        let close: (() => Promise<unknown>) | undefined
        try {
          await fixture.setup(statements.map((sql) => sql.trimEnd().replace(/;$/, "")).join(";\n"))
          const connect = () => {
            if (kind === "mysql") {
              const pool = createPool({ ...fixture.mysql, timezone: "Z" })
              close = () => pool.end()
              return mysql({ client: pool, schema: tables, mode: "default" })
            }
            if (kind === "http") {
              return http({ client: neon(neonUrl) })
            }
            if (kind === "ws") {
              const pool = new NeonPool({ connectionString: neonUrl })
              close = () => pool.end()
              return ws({ client: pool })
            }
            const pool = new pg.Pool({ connectionString: fixture.connectionString })
            close = () => pool.end()
            return pgDriver({ client: pool })
          }
          expect(
            await measureFeatures(
              drizzleAdapter(connect(), { provider, schema: tables })({ schema }),
              "drizzle-" + kind
            )
          ).toMatchObject(expected)
        } finally {
          try {
            await close?.()
          } finally {
            await fixture.drop()
          }
        }
      },
      600000
    )
  }
})
