// What `testDatabase()` gives an app when the tests run on a database that isn't SQLite in memory.
import { drizzleAdapter } from "@better-apps/database-drizzle"
import type { DatabaseAdapter, DatabaseLimits, DatabaseSchema, Row } from "better-apps"
import { afterAll } from "vite-plus/test"
import { closeConnections, takeDatabase } from "./connections.js"
import { mostD1Queries, type Opened, type StatementListener } from "./database.js"
import { databaseKind, providers } from "./kinds.js"

afterAll(closeConnections)

type Transactions = {
  transaction: <Result>(run: (tx: object) => Promise<Result>, config: object) => Promise<Result>
}

/** A database that isn't SQLite in memory. It's made when it's first used, and everything waits for that. */
export function openServer(
  schema: DatabaseSchema,
  heard: StatementListener,
  limits: DatabaseLimits = databaseKind === "d1" ? { queriesPerRequest: mostD1Queries } : {}
): Opened {
  const kind = databaseKind
  if (kind === "sqlite") {
    throw new Error("SQLite in memory has no server.")
  }
  const provider = providers[kind]
  let ready: Promise<DatabaseAdapter> | undefined
  let current: DatabaseAdapter | undefined
  let drizzleDb: Transactions | undefined
  const open = async () => {
    const { db, tables, withTransactions } = await takeDatabase(schema, kind, heard)
    drizzleDb = withTransactions as unknown as Transactions
    current = drizzleAdapter(db, { provider, schema: tables, limits })({ schema })
    return current
  }
  const opened = async () => (ready ??= open())
  const adapter: DatabaseAdapter = {
    id: "drizzle",
    options: { provider },
    schema,
    limits,
    create: async (input) => (await opened()).create(input),
    createMany: async (input) => (await opened()).createMany(input),
    findOne: async (input) => (await opened()).findOne(input),
    findMany: async (input) => (await opened()).findMany(input),
    count: async (input) => (await opened()).count(input),
    countGroups: async (input) => (await opened()).countGroups(input),
    update: async (input) => (await opened()).update(input),
    updateMany: async (input) => (await opened()).updateMany(input),
    incrementOne: async (input) => (await opened()).incrementOne(input),
    consumeOne: async (input) => (await opened()).consumeOne(input),
    deleteMany: async (input) => (await opened()).deleteMany(input),
    batch: async (operations) => (await opened()).batch(operations),
    batchWith: async (input) => (await opened()).batchWith(input),
    withTransaction: (tx) => {
      if (!current) {
        throw new Error("The database isn't there yet, so this transaction isn't of it.")
      }
      return current.withTransaction(tx)
    }
  }
  const readAll = async (from: DatabaseAdapter, models: readonly string[]) => {
    const tables: Row[][] = []
    for (const model of models) {
      tables.push(await from.findMany({ model }))
    }
    return tables
  }
  const readAtOnce = async (models: readonly string[]) => {
    const own = await opened()
    return kind === "d1"
      ? readAll(own, models)
      : drizzleDb!.transaction(async (tx) => readAll(own.withTransaction(tx), models), {
          isolationLevel: "repeatable read"
        })
  }
  return { adapter, readAtOnce }
}
