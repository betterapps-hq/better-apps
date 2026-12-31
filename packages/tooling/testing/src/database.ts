import { DatabaseSync, type SQLInputValue } from "node:sqlite"
import { drizzleAdapter } from "@better-apps/database-drizzle"
import type {
  DatabaseAdapter,
  DatabaseAdapterFactory,
  DatabaseLimits,
  DatabaseSchema,
  FieldAttribute,
  Row,
  WriteOperation
} from "better-apps"
import { integer, sqliteTable, text, type SQLiteColumnBuilderBase } from "drizzle-orm/sqlite-core"
import { drizzle, type SqliteRemoteDatabase } from "drizzle-orm/sqlite-proxy"
import { databaseKind } from "./kinds.js"

/** Hears a statement's SQL before it's run, and its place in the batch it's sent with. One sent alone is at 0. */
export type StatementListener = (sql: string, place: number) => void

/** Hears a write before it's saved, and can stop it or save something else first. */
export type WriteListener = (
  operation: WriteOperation | ({ type: "consumeOne" } & Parameters<DatabaseAdapter["consumeOne"]>[0])
) => void | Promise<void>

/**
 * A database factory for `createBetterApps`. Once the app is there, `app.db` counts, reads and changes its rows. What's
 * here is for what an app can't do by itself.
 */
export type TestDatabase = DatabaseAdapterFactory & {
  /**
   * Calls a function before every write, for each part of a batch. When it throws, nothing of that write is saved, as when
   * the server stops. It can also save something itself, as someone else who gets there first. Returns how to stop that.
   */
  onWrite(listener: WriteListener): () => void
  /** Calls a function with every statement, before it's run. Returns how to stop that. */
  onStatement(listener: StatementListener): () => void
  /**
   * Everything that some tables have at one moment, whatever others save meanwhile. Only the local D1 can't do that, so
   * there it reads them one by one.
   */
  readAtOnce(models: readonly string[]): Promise<Row[][]>
  /** The SQLite database itself, for tests that only run on SQLite: `it.skipIf(!isSqlite)`. */
  readonly sqlite: DatabaseSync
  /**
   * The Drizzle database over it, for an app's own tables and the writes it passes to `app.emit`. Only on SQLite. Create
   * those tables with `sqlite.exec` first.
   */
  readonly db: SqliteRemoteDatabase<Record<string, unknown>>
}

const quote = (name: string) => `"${name.replaceAll('"', '""')}"`
const columnName = (key: string, field: FieldAttribute) => field.fieldName ?? key

// SQLite types and Drizzle columns that match what `better-apps generate` writes for SQLite.
function sqlType(field: FieldAttribute): "TEXT" | "INTEGER" {
  return ["number", "boolean", "date"].includes(field.type as string) ? "INTEGER" : "TEXT"
}

function drizzleColumn(name: string, field: FieldAttribute): SQLiteColumnBuilderBase {
  let column: { notNull(): unknown; unique(): unknown }
  switch (field.type) {
    case "number":
      column = integer(name)
      break
    case "boolean":
      column = integer(name, { mode: "boolean" })
      break
    case "date":
      column = integer(name, { mode: "timestamp_ms" })
      break
    case "json":
    case "string[]":
    case "number[]":
      column = text(name, { mode: "json" })
      break
    default:
      column = text(name)
  }
  if (field.required !== false) {
    column = column.notNull() as typeof column
  }
  if (field.unique) {
    column = column.unique() as typeof column
  }
  return column as unknown as SQLiteColumnBuilderBase
}

/** The CREATE TABLE and CREATE INDEX statements for every table, with the same column names as the Drizzle tables. */
function createStatements(schema: DatabaseSchema): string[] {
  const statements: string[] = []
  for (const table of Object.values(schema)) {
    const columns = [`"id" TEXT PRIMARY KEY NOT NULL`]
    const indexes: string[] = []
    for (const [key, field] of Object.entries(table.fields)) {
      const name = columnName(key, field)
      let column = `${quote(name)} ${sqlType(field)}`
      if (field.required !== false) {
        column += " NOT NULL"
      }
      if (field.unique) {
        column += " UNIQUE"
      }
      if (field.references) {
        const target = schema[field.references.model]!
        const targetField = target.fields[field.references.field]
        const targetColumn = targetField ? columnName(field.references.field, targetField) : field.references.field
        const onDelete = (field.references.onDelete ?? "cascade").toUpperCase()
        column += ` REFERENCES ${quote(target.modelName)}(${quote(targetColumn)}) ON DELETE ${onDelete}`
      }
      columns.push(column)
      if (field.index) {
        indexes.push(
          `CREATE INDEX ${quote(`${table.modelName}_${name}_idx`)} ON ${quote(table.modelName)} (${quote(name)})`
        )
      }
    }
    for (const index of table.indexes ?? []) {
      const names = index.fields.map((key) => {
        const field = table.fields[key]
        return field ? columnName(key, field) : key
      })
      const unique = index.unique ? "UNIQUE " : ""
      indexes.push(
        `CREATE ${unique}INDEX ${quote(`${table.modelName}_${names.join("_")}_idx`)} ON ${quote(table.modelName)} (${names.map(quote).join(", ")})`
      )
    }
    statements.push(`CREATE TABLE ${quote(table.modelName)} (${columns.join(", ")})`, ...indexes)
  }
  return statements
}

function drizzleTables(schema: DatabaseSchema) {
  return Object.fromEntries(
    Object.values(schema).map((table) => {
      const columns: Record<string, SQLiteColumnBuilderBase> = { id: text("id").primaryKey() }
      for (const [key, field] of Object.entries(table.fields)) {
        const name = columnName(key, field)
        columns[name] = drizzleColumn(name, field)
      }
      return [table.modelName, sqliteTable(table.modelName, columns)]
    })
  )
}

type Method = "run" | "all" | "values" | "get"

/**
 * What Cloudflare D1 takes in a statement, so one that's too much for it fails in these tests too.
 * @see https://developers.cloudflare.com/d1/platform/limits/
 */
const d1Limits = {
  sqlLength: 100_000,
  variableNumber: 100,
  exprDepth: 100,
  compoundSelect: 5,
  column: 100,
  functionArg: 32,
  likePatternLength: 50
}

/** The queries that D1 allows a request on its free plan. A batch counts as one. */
export const mostD1Queries = 1000

/** What an app got from `testDatabase()`. */
export interface Opened extends Pick<TestDatabase, "readAtOnce"> {
  adapter: DatabaseAdapter
  sqlite?: DatabaseSync
  db?: SqliteRemoteDatabase<Record<string, unknown>>
}

/** SQLite in memory, with foreign keys enforced and the limits of Cloudflare D1. */
function openMemory(
  schema: DatabaseSchema,
  heard: StatementListener,
  limits: DatabaseLimits = { queriesPerRequest: mostD1Queries }
): Opened {
  const sqlite = new DatabaseSync(":memory:", { limits: d1Limits })
  sqlite.exec("PRAGMA foreign_keys = ON")
  for (const statement of createStatements(schema)) {
    sqlite.exec(statement)
  }
  const query = (sql: string, params: unknown[], method: Method, place = 0) => {
    heard(sql, place)
    const statement = sqlite.prepare(sql)
    const values = params as SQLInputValue[]
    if (method === "run") {
      statement.run(...values)
      return { rows: [] }
    }
    statement.setReturnArrays(true)
    // setReturnArrays makes rows arrays of values, which node:sqlite's types don't follow.
    const rows: unknown = method === "get" ? statement.get(...values) : statement.all(...values)
    return { rows: rows as unknown[] }
  }
  const batch = async (queries: { sql: string; params: unknown[]; method: Method }[]) => {
    sqlite.exec("BEGIN")
    try {
      const results = queries.map(({ sql, params, method }, place) => query(sql, params, method, place))
      sqlite.exec("COMMIT")
      return results
    } catch (error) {
      sqlite.exec("ROLLBACK")
      throw error
    }
  }
  const tables = drizzleTables(schema)
  const db = drizzle(async (sql, params, method) => query(sql, params, method), batch, { schema: tables })
  const adapter = drizzleAdapter(db, { provider: "sqlite", schema: tables, limits })({ schema })
  // SQLite reads them all before anyone else has a turn.
  const readAtOnce = async (models: readonly string[]) =>
    Promise.all(models.map(async (model) => adapter.findMany({ model })))
  return { adapter, readAtOnce, sqlite, db }
}

/** An adapter that tells of its writes. A plain object, so a test can replace what's in it. */
function telling(adapter: DatabaseAdapter, listeners: ReadonlySet<WriteListener>): DatabaseAdapter {
  const check = async (operations: readonly Parameters<WriteListener>[0][]) => {
    for (const listener of listeners) {
      for (const operation of operations) {
        await listener(operation)
      }
    }
  }
  return {
    ...adapter,
    create: async (input) => check([{ type: "create", ...input }]).then(async () => adapter.create(input)),
    createMany: async (input) => check([{ type: "createMany", ...input }]).then(async () => adapter.createMany(input)),
    update: async (input) => check([{ type: "update", ...input }]).then(async () => adapter.update(input)),
    updateMany: async (input) => check([{ type: "updateMany", ...input }]).then(async () => adapter.updateMany(input)),
    incrementOne: async (input) =>
      check([{ type: "incrementOne", ...input }]).then(async () => adapter.incrementOne(input)),
    consumeOne: async (input) => check([{ type: "consumeOne", ...input }]).then(async () => adapter.consumeOne(input)),
    deleteMany: async (input) => check([{ type: "deleteMany", ...input }]).then(async () => adapter.deleteMany(input)),
    batch: async (operations) => check(operations).then(async () => adapter.batch(operations)),
    batchWith: async (input) => check(input.operations).then(async () => adapter.batchWith(input)),
    withTransaction: (tx) => telling(adapter.withTransaction(tx), listeners)
  }
}

/**
 * The other databases, with their drivers and what makes their tables. They're only there when the tests run on one. The
 * path is a variable so that bundlers don't follow it, since stories and test Workers use `testDatabase()` too.
 */
const serverPath = "./server.js"
const server =
  databaseKind === "sqlite" ? null : ((await import(/* @vite-ignore */ serverPath)) as typeof import("./server.js"))

/**
 * A database for the features' tables, reached through `@better-apps/database-drizzle`, so tests run the same queries an app
 * runs. Pass it as `database` to `createBetterApps`; each app gets a database of its own, without rows, with every table
 * and index. It's SQLite in memory, unless the tests run with a `--mode`, such as `--mode postgres`. `limits` says what
 * the database takes, for tests of what happens then. SQLite and D1 have those of D1's free plan without it.
 */
export function testDatabase({ limits }: { limits?: DatabaseLimits | undefined } = {}): TestDatabase {
  const listeners = new Set<StatementListener>()
  const writeListeners = new Set<WriteListener>()
  const heard: StatementListener = (sql, place) => listeners.forEach((listener) => listener(sql, place))
  let current: Opened | undefined
  const created = () => {
    if (!current) {
      throw new Error("The test database is created when createBetterApps runs.")
    }
    return current
  }
  const factory: DatabaseAdapterFactory = ({ schema }) => {
    current = server ? server.openServer(schema, heard, limits) : openMemory(schema, heard, limits)
    return telling(current.adapter, writeListeners)
  }
  const onlySqlite = (key: "sqlite" | "db") => ({
    get: () => {
      const value = created()[key]
      if (!value) {
        throw new Error(`This runs on ${databaseKind}. Skip the test unless \`isSqlite\`.`)
      }
      return value
    }
  })
  const added: Pick<TestDatabase, "onWrite" | "onStatement" | "readAtOnce"> = {
    onWrite: (listener) => {
      writeListeners.add(listener)
      return () => void writeListeners.delete(listener)
    },
    onStatement: (listener) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    readAtOnce: async (models) => created().readAtOnce(models)
  }
  return Object.defineProperties(Object.assign(factory, added), {
    sqlite: onlySqlite("sqlite"),
    db: onlySqlite("db")
  }) as TestDatabase
}
