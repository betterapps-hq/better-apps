import { hideQueryValues, type Row, type DatabaseAdapterFactory } from "@better-apps/core"
import { sqlAdapter, type SqlConnection, type SqlOptions } from "@better-apps/core/db/sql"
import {
  CompiledQuery,
  DummyDriver,
  Kysely,
  SqliteAdapter,
  SqliteIntrospector,
  SqliteQueryCompiler,
  type DatabaseConnection,
  type Dialect,
  type Driver
} from "kysely"

export interface D1Result {
  results: Row[]
  meta: { changes: number }
}
export interface D1Statement {
  bind(...args: unknown[]): D1Statement
  all(): Promise<D1Result>
}
/** The D1 binding supplied to a Worker. */
export interface D1Binding {
  prepare(query: string): D1Statement
  batch(statements: D1Statement[]): Promise<D1Result[]>
}

function unsupported(): never {
  throw new Error("D1 requires an atomic batch. Use batch or batchWith instead of an interactive transaction.")
}

function prepare(db: D1Binding, query: CompiledQuery) {
  const stmt = db.prepare(query.sql)
  return query.parameters.length ? stmt.bind(...query.parameters) : stmt
}

/** D1 executes each compiled query remotely. It has no connection pool or interactive transactions. */
export function d1Dialect(db: D1Binding): Dialect {
  class DriverForD1 extends DummyDriver {
    override async beginTransaction() {
      return unsupported()
    }
    override async acquireConnection(): Promise<DatabaseConnection> {
      return {
        async executeQuery<R>(query: CompiledQuery) {
          const { results, meta } = await prepare(db, query).all()
          return { rows: results as R[], numAffectedRows: BigInt(meta.changes) }
        },
        streamQuery() {
          throw new Error("D1 does not stream query results.")
        }
      }
    }
  }
  return {
    createDriver: (): Driver => new DriverForD1(),
    createAdapter: () => new SqliteAdapter(),
    createQueryCompiler: () => new SqliteQueryCompiler(),
    createIntrospector: (client) => new SqliteIntrospector(client)
  }
}

function isCompiled(query: unknown): query is CompiledQuery {
  return (
    !!query &&
    typeof query === "object" &&
    "sql" in query &&
    typeof query.sql === "string" &&
    "parameters" in query &&
    Array.isArray(query.parameters)
  )
}

/** Accept compiled Kysely writes in batchWith and run them on the same binding. */
export function d1Adapter(db: D1Binding, options: Pick<SqlOptions, "generateId"> = {}): DatabaseAdapterFactory {
  const client = new Kysely({ dialect: d1Dialect(db) })
  const connection: SqlConnection = {
    client,
    query: async (sql, args) => (await client.executeQuery<Row>(CompiledQuery.raw(sql, args))).rows,
    execute: async (sql, args) => Number((await client.executeQuery(CompiledQuery.raw(sql, args))).numAffectedRows),
    transaction: unsupported,
    bind: unsupported,
    async sqliteBatch(queries, statements, conditional) {
      if (!queries.every(isCompiled)) {
        throw new TypeError("Supply compiled Kysely writes for D1.")
      }
      const batch = [...queries, ...statements.map((s) => CompiledQuery.raw(s.sql, s.parameters))].map((q) =>
        prepare(db, q)
      )
      if (!batch.length) {
        if (conditional) {
          throw new TypeError("A conditional batch requires a write.")
        }
        return []
      }
      // As in the Drizzle adapter, a unique invalid JSON path rolls back only a losing conditional batch.
      const marker = "better-apps-unchanged-" + crypto.randomUUID()
      if (conditional) {
        batch.splice(1, 0, db.prepare("SELECT CASE WHEN changes()=0 THEN json_extract('{}', ?) END").bind(marker))
      }
      try {
        return await db.batch(batch)
      } catch (error) {
        if (conditional && error instanceof Error && error.message.includes(marker)) {
          return false
        }
        hideQueryValues(error)
        throw error
      }
    }
  }
  return sqlAdapter("kysely", connection, { provider: "sqlite", generateId: options.generateId })
}
