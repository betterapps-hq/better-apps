// The databases that the tests run on. It's SQLite in memory, unless `vp test --mode` names another one: `d1` runs
// Cloudflare's own runtime on this computer, and `postgres` and `mysql` need the servers that
// `pnpm test:postgres` and `pnpm test:mysql` start.
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { pathToFileURL } from "node:url"
import { drizzleAdapter, type DrizzleDatabase } from "@better-apps/database-drizzle"
import { testDatabase, type TestDatabase } from "@better-apps/testing"
import type { DatabaseAdapter, DatabaseAdapterFactory } from "better-apps"
import { afterAll, vi } from "vite-plus/test"

type Provider = "sqlite" | "pg" | "mysql"

/** One of the databases that tests take turns with. */
type Connection = {
  db: DrizzleDatabase
  /** Runs statements one after the other. */
  run: (statements: readonly string[]) => Promise<void>
  /** Whether it has tables already. */
  hasTables: () => Promise<boolean>
  close?: () => Promise<void>
}

/** A test that's over can still be sending messages, so each one gets the database that was used longest ago. */
const connectionsPerFile = 6

const name = (process.env["BETTER_APPS_TEST_DATABASE"] ?? "sqlite") as "sqlite" | "d1" | "postgres" | "mysql"

/** For tests of how SQLite finds rows, or that write to it directly. */
export const isSqlite = name === "sqlite"

/** For tests of how many queries something takes. D1 allows 50 for each request, and every statement is one. */
export const countsQueries = name === "sqlite" || name === "d1"

/** Hears of every statement that's run. */
type Listener = (sql: string) => void

const listeners = new Set<Listener>()
const heard = (sql: string) => listeners.forEach((listener) => listener(sql))

const provider = (process.env["BETTER_APPS_TEST_PROVIDER"] ?? "sqlite") as Provider
const generated = (file: string) => join(import.meta.dirname, "../.generated", file)
const readTables = async () =>
  (await import(pathToFileURL(generated(`${provider}.ts`)).href)) as Record<string, unknown>
const quoted = (table: string) => (provider === "mysql" ? `\`${table}\`` : `"${table}"`)
const worker = `webhooks_${process.env["VITEST_POOL_ID"] ?? "0"}`

type Statement = { sql: string; params: readonly unknown[] }
type D1Call = "all" | "raw" | "run" | "batch"

/** Runs next to the databases, as an app does. Miniflare's own way in from Node takes four times as long. */
const d1Worker = `export default {
  async fetch(request, env) {
    const { id, call, statements } = await request.json()
    const made = statements.map(({ sql, params }) => env[id].prepare(sql).bind(...params))
    try {
      return Response.json({ result: call === "batch" ? await env[id].batch(made) : await made[0][call]() })
    } catch (error) {
      return Response.json({ error: error.message })
    }
  }
}`

async function openD1(schema: Record<string, unknown>): Promise<Connection[]> {
  const [{ Miniflare }, { drizzle }] = await Promise.all([import("miniflare"), import("drizzle-orm/d1")])
  const names = Array.from({ length: connectionsPerFile }, (_, index) => `DB${index}`)
  const miniflare = new Miniflare({
    workers: [
      {
        config: {
          name: "webhooks",
          compatibilityDate: "2026-12-01",
          manifest: { mainModule: "index.js", modules: { "index.js": { type: "esm", contents: d1Worker } } },
          env: Object.fromEntries(names.map((id) => [id, { type: "d1" as const, id }]))
        }
      }
    ]
  })
  return names.map((id, index): Connection => {
    const send = async (call: D1Call, statements: readonly Statement[]) => {
      const body = JSON.stringify({ id, call, statements })
      const response = await miniflare.dispatchFetch("http://localhost/", { method: "POST", body })
      const answer = (await response.json()) as { result: unknown } | { error: string }
      if ("error" in answer) {
        throw new Error(answer.error)
      }
      return answer.result
    }
    const statement = (sql: string, params: readonly unknown[] = []) => ({
      sql,
      params,
      bind: (...values: unknown[]) => statement(sql, values),
      all: async () => send("all", [{ sql, params }]),
      raw: async () => send("raw", [{ sql, params }]),
      run: async () => send("run", [{ sql, params }])
    })
    const d1 = {
      prepare: (sql: string) => {
        heard(sql)
        return statement(sql)
      },
      batch: async (statements: readonly Statement[]) => send("batch", statements)
    }
    return {
      db: drizzle(d1 as unknown as Parameters<typeof drizzle>[0], { schema }),
      run: async (statements) => {
        await send(
          "batch",
          statements.map((sql) => ({ sql, params: [] }))
        )
      },
      hasTables: async () => {
        const sql = "SELECT 1 FROM sqlite_master WHERE name = 'webhook_destination'"
        return ((await send("raw", [{ sql, params: [] }])) as unknown[]).length > 0
      },
      ...(index === 0 ? { close: async () => miniflare.dispose() } : {})
    }
  })
}

const servers = {
  postgres: "postgres://postgres:postgres@localhost:15432",
  mysql: "mysql://root:mysql@localhost:13306"
}

async function openPostgres(schema: Record<string, unknown>): Promise<Connection[]> {
  const [{ default: pg }, { drizzle }] = await Promise.all([import("pg"), import("drizzle-orm/node-postgres")])
  const admin = new pg.Client(`${servers.postgres}/better_apps`)
  await admin.connect()
  const connections: Connection[] = []
  for (let index = 0; index < connectionsPerFile; index += 1) {
    const database = `${worker}_${index}`
    const { rowCount } = await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", [database])
    if (rowCount === 0) {
      await admin.query(`CREATE DATABASE "${database}"`)
    }
    const pool = new pg.Pool({ connectionString: `${servers.postgres}/${database}`, max: 6 })
    connections.push({
      db: drizzle({ client: pool, schema, logger: { logQuery: heard } }),
      run: async (statements) => {
        await pool.query(statements.join(";\n"))
      },
      hasTables: async () =>
        (await pool.query("SELECT to_regclass('webhook_destination') AS found")).rows[0].found !== null,
      close: async () => pool.end()
    })
  }
  await admin.end()
  return connections
}

async function openMysql(schema: Record<string, unknown>): Promise<Connection[]> {
  const [{ createConnection, createPool }, { drizzle }] = await Promise.all([
    import("mysql2/promise"),
    import("drizzle-orm/mysql2")
  ])
  const admin = await createConnection(`${servers.mysql}/better_apps`)
  const connections: Connection[] = []
  for (let index = 0; index < connectionsPerFile; index += 1) {
    const database = `${worker}_${index}`
    await admin.query(`CREATE DATABASE IF NOT EXISTS \`${database}\``)
    const pool = createPool({ uri: `${servers.mysql}/${database}`, connectionLimit: 6 })
    connections.push({
      db: drizzle({ client: pool, schema, mode: "default", logger: { logQuery: heard } }),
      run: async (statements) => {
        // Settings such as the one for foreign keys are of one connection.
        const connection = await pool.getConnection()
        try {
          for (const statement of statements) {
            await connection.query(statement)
          }
        } finally {
          connection.release()
        }
      },
      hasTables: async () => {
        const [rows] = await pool.query("SHOW TABLES LIKE 'webhook_destination'")
        return Array.isArray(rows) && rows.length > 0
      },
      close: async () => pool.end()
    })
  }
  await admin.end()
  return connections
}

/** Statements that take every row out of some tables. */
function emptied(tables: readonly string[]): string[] {
  const deletes = tables.map((table) => `DELETE FROM ${quoted(table)}`)
  switch (provider) {
    case "pg":
      return [`TRUNCATE ${tables.map(quoted).join(", ")} CASCADE`]
    case "mysql":
      return ["SET FOREIGN_KEY_CHECKS = 0", ...deletes, "SET FOREIGN_KEY_CHECKS = 1"]
    case "sqlite":
      return ["PRAGMA defer_foreign_keys = ON", ...deletes]
  }
}

async function openAll() {
  const schema = await readTables()
  const statements = JSON.parse(readFileSync(generated(`${provider}.json`), "utf8")) as string[]
  const open = { d1: openD1, postgres: openPostgres, mysql: openMysql, sqlite: async () => [] }
  const connections = await open[name](schema)
  afterAll(async () => {
    await Promise.all(connections.map(async ({ close }) => close?.()))
  })
  const tables = statements.flatMap((sql) => /^CREATE TABLE [`"](\w+)[`"]/.exec(sql)?.[1] ?? [])
  let turn = 0
  return () => {
    const { db, run, hasTables } = connections[turn % connections.length]!
    turn += 1
    return { db, schema, prepare: async () => run((await hasTables()) ? emptied(tables) : statements) }
  }
}

const take = isSqlite ? null : await openAll()

type Tables = Record<string, unknown>[][]

/** Reads whole tables from one moment, whatever others save meanwhile. */
const atOnce = new WeakMap<DatabaseAdapter, (models: readonly string[]) => Promise<Tables>>()

/** Whether several tables can be read from one moment. The local D1 can't, and has one writer at a time like SQLite. */
export const canReadAtOnce = name !== "d1"

/** Everything that some tables had at one moment. SQLite reads them all before anyone else has a turn. */
export const readAtOnce = async (db: DatabaseAdapter, models: readonly string[]): Promise<Tables> =>
  atOnce.get(db)?.(models) ?? Promise.all(models.map(async (model) => db.findMany({ model })))

type Transactions = {
  transaction: <Result>(run: (tx: object) => Promise<Result>, config: object) => Promise<Result>
}

/** A database without rows that isn't SQLite. Everything waits until its tables are there and empty. */
function serverDatabase(): TestDatabase {
  const factory: DatabaseAdapterFactory = (options) => {
    const { db, schema, prepare } = take!()
    const adapter = drizzleAdapter(db, { provider, schema })(options)
    const isReady = prepare()
    // Whoever reads or writes first hears of what went wrong.
    isReady.catch(() => undefined)
    const waiting = new Proxy(adapter, {
      get(target, key, receiver) {
        const value: unknown = Reflect.get(target, key, receiver)
        return typeof value === "function"
          ? async (...args: unknown[]) => {
              await isReady
              return (value as (...given: unknown[]) => unknown).apply(target, args)
            }
          : value
      }
    })
    if (provider !== "sqlite") {
      const isolationLevel = "repeatable read"
      atOnce.set(waiting, async (models) => {
        await isReady
        return (db as unknown as Transactions).transaction(
          async (tx) => {
            const reader = drizzleAdapter(tx as typeof db, { provider, schema })(options)
            const tables: Tables = []
            for (const model of models) {
              tables.push(await reader.findMany({ model }))
            }
            return tables
          },
          { isolationLevel }
        )
      })
    }
    return waiting
  }
  return Object.defineProperty(factory, "sqlite", {
    get: () => {
      throw new Error(`This runs on ${name}. Skip the test unless \`isSqlite\`.`)
    }
  }) as TestDatabase
}

/** A database of its own for an app in a test, on the kind that the tests run on. */
export const openDatabase = (): TestDatabase => (isSqlite ? testDatabase() : serverDatabase())

/** Calls a function with every statement that's run on a database, before it is. Returns how to stop that. */
export function onStatement(database: TestDatabase, listener: Listener): () => void {
  if (!isSqlite) {
    listeners.add(listener)
    return () => void listeners.delete(listener)
  }
  const { sqlite } = database
  // Never one that something listens to already, for a test that does this twice.
  const prepare = DatabaseSync.prototype.prepare.bind(sqlite)
  const spy = vi.spyOn(sqlite, "prepare").mockImplementation((sql) => {
    listener(sql)
    return prepare(sql)
  })
  return () => spy.mockRestore()
}
