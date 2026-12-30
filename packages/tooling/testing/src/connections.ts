// The databases behind `testDatabase()` when it isn't SQLite in memory. Tests take turns with a few of them, each with
// the tables of the app that asks.
import { createHash } from "node:crypto"
import { basename } from "node:path"
import type { DrizzleDatabase } from "@better-apps/database-drizzle"
import type { DatabaseSchema } from "better-apps"
import type { Miniflare } from "miniflare"
import type { StatementListener } from "./database.js"
import { providers, type ServerKind } from "./kinds.js"
import { makeTables, type TableSet } from "./tables.js"

/** One of the databases that tests take turns with. */
interface Connection {
  /** Drizzle's database, which tells of every statement. */
  open(heard: StatementListener): DrizzleDatabase
  /** Runs statements one after the other. */
  run(statements: readonly string[]): Promise<void>
  /** Whether it had its tables already, from the last time. */
  hasTables: boolean
}

/** A test that's over can still be writing, so each one gets the database that was used longest ago. */
const databasesPerApp = 6

const servers = {
  postgres: "postgres://postgres:postgres@localhost:15432",
  mysql: "mysql://root:mysql@localhost:13306"
}

const closing: (() => Promise<unknown>)[] = []

/** Ends every connection. Later tests of the same file can't open one. */
export async function closeConnections(): Promise<void> {
  await Promise.all(closing.splice(0).map(async (close) => close()))
}

/** A name of its own for each package, folder, worker and set of tables, since they can all run at once. */
function databaseName({ hash }: TableSet, index: number): string {
  const folder = process.cwd()
  const place = createHash("sha256").update(folder).digest("hex").slice(0, 6)
  const name = basename(folder).replace(/\W/g, "_").slice(0, 20)
  return `${name}_${place}_${hash}_${process.env["VITEST_POOL_ID"] ?? "0"}_${index}`
}

async function openPostgres(set: TableSet, index: number): Promise<Connection> {
  const [{ default: pg }, { drizzle }] = await Promise.all([import("pg"), import("drizzle-orm/node-postgres")])
  const name = databaseName(set, index)
  const admin = new pg.Client(`${servers.postgres}/better_apps`)
  await admin.connect()
  const { rowCount } = await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", [name])
  if (rowCount === 0) {
    await admin.query(`CREATE DATABASE "${name}"`)
  }
  await admin.end()
  const pool = new pg.Pool({ connectionString: `${servers.postgres}/${name}`, max: 6 })
  closing.push(async () => pool.end())
  // All of them are made at once, so any of them tells.
  const { rows } = await pool.query("SELECT 1 FROM pg_tables WHERE schemaname = 'public' LIMIT 1")
  return {
    open: (heard) => drizzle({ client: pool, schema: set.tables, logger: { logQuery: heard } }),
    run: async (statements) => {
      await pool.query(statements.join(";\n"))
    },
    hasTables: rows.length > 0
  }
}

async function openMysql(set: TableSet, index: number): Promise<Connection> {
  const [{ createConnection, createPool }, { drizzle }] = await Promise.all([
    import("mysql2/promise"),
    import("drizzle-orm/mysql2")
  ])
  const name = databaseName(set, index)
  const admin = await createConnection(`${servers.mysql}/better_apps`)
  const count = async () => {
    const [rows] = await admin.query("SHOW TABLES FROM ??", [name])
    return (rows as unknown[]).length
  }
  await admin.query("CREATE DATABASE IF NOT EXISTS ??", [name])
  const found = await count()
  if (found > 0 && found < set.names.length) {
    // MySQL makes tables one by one, and a run that was stopped left some out.
    await admin.query("DROP DATABASE ??", [name])
    await admin.query("CREATE DATABASE ??", [name])
  }
  await admin.end()
  const pool = createPool({ uri: `${servers.mysql}/${name}`, connectionLimit: 6 })
  closing.push(async () => pool.end())
  return {
    open: (heard) => drizzle({ client: pool, schema: set.tables, mode: "default", logger: { logQuery: heard } }),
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
    hasTables: found >= set.names.length
  }
}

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

/** One runtime takes a second to start, so all apps of a file share it. */
const databasesPerRuntime = 60
const runtimes: Promise<Miniflare>[] = []
let lastD1 = -1

async function startRuntime(): Promise<Miniflare> {
  const { Miniflare: Runtime } = await import("miniflare")
  const ids = Array.from({ length: databasesPerRuntime }, (_, index) => `DB${index}`)
  const runtime = new Runtime({
    workers: [
      {
        config: {
          name: "tests",
          // Miniflare refuses a date after the clock's, which a test may have set back.
          compatibilityDate: "2024-01-01",
          manifest: { mainModule: "index.js", modules: { "index.js": { type: "esm", contents: d1Worker } } },
          env: Object.fromEntries(ids.map((id) => [id, { type: "d1" as const, id }]))
        }
      }
    ]
  })
  closing.push(async () => runtime.dispose())
  return runtime
}

async function openD1(set: TableSet): Promise<Connection> {
  const { drizzle } = await import("drizzle-orm/d1")
  lastD1 += 1
  const id = `DB${lastD1 % databasesPerRuntime}`
  const runtime = await (runtimes[Math.floor(lastD1 / databasesPerRuntime)] ??= startRuntime())
  const send = async (call: D1Call, statements: readonly Statement[]) => {
    const body = JSON.stringify({ id, call, statements })
    const response = await runtime.dispatchFetch("http://localhost/", { method: "POST", body })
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
  return {
    open: (heard) => {
      const d1 = {
        prepare: (sql: string) => {
          heard(sql)
          return statement(sql)
        },
        batch: async (statements: readonly Statement[]) => send("batch", statements)
      }
      return drizzle(d1 as unknown as Parameters<typeof drizzle>[0], { schema: set.tables })
    },
    run: async (statements) => {
      await send(
        "batch",
        statements.map((sql) => ({ sql, params: [] }))
      )
    },
    hasTables: false
  }
}

const openers = { d1: openD1, postgres: openPostgres, mysql: openMysql }

/** Statements that take every row out of some tables. */
function emptied(names: readonly string[], kind: ServerKind): string[] {
  const deletes = (quote: string) => names.map((name) => `DELETE FROM ${quote}${name}${quote}`)
  switch (providers[kind]) {
    case "pg":
      return [`TRUNCATE ${names.map((name) => `"${name}"`).join(", ")} CASCADE`]
    case "mysql":
      return ["SET FOREIGN_KEY_CHECKS = 0", ...deletes("`"), "SET FOREIGN_KEY_CHECKS = 1"]
    case "sqlite":
      return ["PRAGMA defer_foreign_keys = ON", ...deletes('"')]
  }
}

/** The databases with one set of tables, and whose turn it is. */
const opened = new Map<string, { turn: number; connections: Promise<Connection>[] }>()

/** Takes the next database with the tables of an app, without any rows. */
export async function takeDatabase(schema: DatabaseSchema, kind: ServerKind, heard: StatementListener) {
  const set = await makeTables(schema, kind)
  const group = opened.get(set.hash) ?? { turn: 0, connections: [] }
  opened.set(set.hash, group)
  const index = group.turn % databasesPerApp
  group.turn += 1
  const connection = await (group.connections[index] ??= openers[kind](set, index))
  await connection.run(connection.hasTables ? emptied(set.names, kind) : set.statements)
  connection.hasTables = true
  return { db: connection.open(heard), tables: set.tables }
}
