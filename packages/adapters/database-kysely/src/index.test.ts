import { createRequire } from "node:module"
import { DatabaseSync } from "node:sqlite"
import { adapterTestSchema as schema, runAdapterTests } from "@better-apps/adapter-test"
import { generateTables } from "@better-apps/cli"
import {
  DummyDriver,
  Kysely,
  MssqlDialect,
  MysqlDialect,
  SqliteDialect,
  type SqliteDatabase,
  PostgresDialect,
  type Transaction
} from "kysely"
import { createPool } from "mysql2"
import pg from "pg"
import * as tarn from "tarn"
import * as tedious from "tedious"
import { it, describe, expect, beforeAll, beforeEach, afterAll } from "vite-plus/test"
import { featureCase } from "../../../tooling/adapter-test/test/feature-case.js"
import { fullRun } from "../../../tooling/adapter-test/test/feature-performance.js"
import { featureSchema } from "../../../tooling/adapter-test/test/feature-seeds.js"
import { providers, enabled, sqlFixture, sqlTests } from "../../../tooling/adapter-test/test/sql.js"
import { nativeSqliteDialect, kyselyAdapter, transactionWrite } from "./index.js"

it("keeps parameters separate through Kysely and binds callbacks to its transaction", async () => {
  const queries: string[] = []
  const dialect = new PostgresDialect({ pool: new pg.Pool() })
  const database = new Kysely({
    dialect: {
      createDriver: () => new DummyDriver(),
      createAdapter: () => dialect.createAdapter(),
      createIntrospector: (db) => dialect.createIntrospector(db),
      createQueryCompiler: () => dialect.createQueryCompiler()
    },
    log: (event) => {
      queries.push(event.query.sql)
    }
  })
  try {
    const db = kyselyAdapter(database)({ schema })
    expect(await db.findOne({ model: "comment", where: [{ field: "id", value: "keep-private" }] })).toBeNull()
    expect(queries[0]).toContain("$1")
    expect(queries[0]).not.toContain("keep-private")
    await db.findOne({ model: "reaction", where: [{ field: "id", value: "private-id" }], join: { comment: true } })
    expect(queries).toHaveLength(2)
    expect(queries[1]).toMatch(/left join/i)
    expect(queries[1]).not.toContain("private-id")
    expect(
      await db.batchWith({
        queries: [transactionWrite<Transaction<unknown>>(async (tx) => (tx.isTransaction ? 1 : 0))],
        operations: []
      })
    ).toBe(true)
    expect(() => kyselyAdapter(database)({ schema }).withTransaction({})).toThrow(/Kysely/)
  } finally {
    await database.destroy()
  }
})
for (const name of [...providers, "node:sqlite"] as const) {
  const provider = name === "node:sqlite" ? "sqlite" : name
  describe.runIf(enabled(provider))(`Kysely on ${name}`, () => {
    const schemaForRun = fullRun ? featureSchema : schema
    const f = sqlFixture(provider)
    let client: Kysely<unknown>
    beforeAll(
      async () => {
        const require = createRequire(import.meta.url)
        const SQLite = require("better-sqlite3") as new (path: string) => SqliteDatabase
        const dialects = {
          mssql: () =>
            new MssqlDialect({
              tarn: { ...tarn, options: { min: 0, max: 5 } },
              tedious: {
                ...tedious,
                connectionFactory: () =>
                  new tedious.Connection({
                    server: f.sqlServer.server,
                    authentication: {
                      type: "default",
                      options: { userName: f.sqlServer.user, password: f.sqlServer.password }
                    },
                    options: { ...f.sqlServer.options, port: f.sqlServer.port, database: f.sqlServer.database }
                  })
              }
            }),
          cockroachdb: () => new PostgresDialect({ pool: new pg.Pool({ connectionString: f.connectionString }) }),
          pg: () => new PostgresDialect({ pool: new pg.Pool({ connectionString: f.connectionString }) }),
          mysql: () => new MysqlDialect({ pool: createPool({ ...f.mysql, timezone: "Z" }) }),
          sqlite: () => new SqliteDialect({ database: new SQLite(f.file) })
        }
        client = new Kysely({
          dialect: name === "node:sqlite" ? nativeSqliteDialect(new DatabaseSync(f.file)) : dialects[provider]()
        })
        const database = kyselyAdapter(client, f.options)
        const { code } = await generateTables({ database, tables: schemaForRun })
        await f.setup(code!)
      },
      fullRun ? 120000 : undefined
    )
    if (!fullRun) {
      beforeEach(f.clear)
    }
    afterAll(
      async () => {
        try {
          await client?.destroy()
        } finally {
          await f.drop()
        }
      },
      fullRun ? 120000 : undefined
    )
    const open = () => kyselyAdapter(client, f.options)({ schema: schemaForRun })
    if (fullRun) {
      return featureCase("kysely-" + name, open)
    }
    runAdapterTests(it, open)
    sqlTests("kysely-" + name, open, (run) => client.transaction().execute(run))
  })
}
