import type { DatabaseAdapterFactory, Row } from "@better-apps/core"
import { joinedRows, toSnakeCase, type DatabaseSchema } from "@better-apps/core/db/adapter"
import { sqlAdapter, type SqlConnection, type SqlOptions } from "@better-apps/core/db/sql"
import { CompiledQuery, sql, type Kysely } from "kysely"
export { transactionWrite } from "@better-apps/core/db/sql"

function attributes(schema: DatabaseSchema, table: string) {
  const model = Object.values(schema).find((entry) => entry.modelName === table)!
  return ["id", ...Object.entries(model.fields).map(([name, field]) => field.fieldName ?? name)]
}

/** Use an existing Kysely instance with the PostgreSQL, SQL Server, MySQL or SQLite dialect. */
export function kyselyAdapter<DB>(database: Kysely<DB>, options: SqlOptions = {}): DatabaseAdapterFactory {
  function bind(client: object): SqlConnection {
    if (!("executeQuery" in client) || typeof client.executeQuery !== "function") {
      throw new TypeError("Expected a Kysely transaction.")
    }
    const db = client as Kysely<unknown>
    const connection: SqlConnection = {
      client,
      readRelations(input, schema) {
        // A to-one lookup needs neither JSON aggregation nor a separate parent page.
        const { where, joins = [], select, table, matchAny, after, offset, distinct } = input
        const filter = where[0],
          link = joins[0]
        if (
          joins.length !== 1 ||
          !link?.unique ||
          matchAny ||
          after ||
          offset ||
          distinct ||
          where.length !== 1 ||
          filter?.type !== "field" ||
          filter.column !== "id" ||
          filter.operator !== "eq" ||
          typeof filter.value !== "string" ||
          filter.mode !== "sensitive"
        ) {
          return
        }
        const target = (name: string) =>
          options.schemaName ? sql.id(options.schemaName, toSnakeCase(name)) : sql.id(toSnakeCase(name))
        const parent = select?.length ? select : attributes(schema, table)
        const child = attributes(schema, link.table)
        const fields = (keys: string[], alias: string) =>
          keys.map((key, i) => sql.id(alias, toSnakeCase(key)).as(alias + i))
        const unpack = (row: Row, keys: string[], alias: string) =>
          Object.fromEntries(keys.map((key, i) => [key, row[alias + i]]))
        return db
          .selectFrom(sql<Row>`${target(table)}`.as("p"))
          .leftJoin(sql<Row>`${target(link.table)}`.as("c"), (join) =>
            join.on(sql<boolean>`${sql.id("p", toSnakeCase(link.from))} = ${sql.id("c", toSnakeCase(link.to))}`)
          )
          .select([...fields(parent, "p"), ...fields(child, "c")])
          .where(sql<boolean>`${sql.id("p", "id")} = ${filter.value}`)
          .execute()
          .then((rows) =>
            rows.map((row) =>
              Object.assign(unpack(row, parent, "p"), {
                [joinedRows]: [row.c0 === null ? [] : [unpack(row, child, "c")]]
              })
            )
          )
      },
      query: async (sql, parameters) => (await db.executeQuery<Row>(CompiledQuery.raw(sql, parameters))).rows,
      execute: async (sql, parameters) =>
        Number((await db.executeQuery(CompiledQuery.raw(sql, parameters))).numAffectedRows),
      transaction: (run) => (db.isTransaction ? run(connection) : db.transaction().execute((tx) => run(bind(tx)))),
      bind
    }
    return connection
  }
  return sqlAdapter("kysely", bind(database), options)
}

export { nativeSqliteDialect, type NativeSqlite } from "./native.js"
export { d1Adapter, d1Dialect, type D1Binding, type D1Result, type D1Statement } from "./d1.js"
