import { createRequire } from "node:module"
import { DatabaseSync } from "node:sqlite"
import { generateTables } from "@better-apps/cli"
import type { DatabaseSchema } from "@better-apps/core"
import { Kysely, MssqlDialect, MysqlDialect, SqliteDialect, type SqliteDatabase, PostgresDialect } from "kysely"
import { createPool } from "mysql2"
import pg from "pg"
import * as tarn from "tarn"
import * as tedious from "tedious"
import { sqlFixture, type providers } from "../../../tooling/adapter-test/test/sql.js"
import { nativeSqliteDialect, kyselyAdapter } from "../src/index.js"

export async function generatedKysely(
  name: (typeof providers)[number] | "node:sqlite",
  schemaForRun: DatabaseSchema,
  f = sqlFixture(name === "node:sqlite" ? "sqlite" : name)
) {
  const provider = name === "node:sqlite" ? "sqlite" : name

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
    // A migration can replace a schema before the first query. Kysely only closes initialized connections.
    sqlite: () => new SqliteDialect({ database: async () => new SQLite(f.file) })
  }
  const native = name === "node:sqlite" ? new DatabaseSync(f.file) : undefined
  const client = new Kysely<unknown>({
    dialect: native ? nativeSqliteDialect(native) : dialects[provider]()
  })
  try {
    const database = kyselyAdapter(client, f.options)
    const { code } = await generateTables({ database, tables: schemaForRun })
    await f.setup(code!)

    return {
      client,
      database,
      open: (generateId?: (table: string) => string) =>
        kyselyAdapter(client, { ...f.options, generateId })({ schema: schemaForRun }),
      close
    }
  } catch (error) {
    await close()
    throw error
  }
  async function close() {
    try {
      await client.destroy()
    } finally {
      // Some suites migrate twice without executing a query. Kysely never acquired that connection.
      if (native?.isOpen) {
        native.close()
      }
      await f.drop()
    }
  }
}
