// The app's database and its files, in memory: on the SQLite that D1 is made of, with the app's own migrations. Void's
// own test environment asks a separate process for each query, which takes minutes for all of the sample café.
import { DatabaseSync, type SQLInputValue } from "node:sqlite"

/** Every migration, with its name first. Vite reads them, so a browser has them too. */
const migrations = import.meta.glob<string>("../db/migrations/*.sql", { query: "?raw", import: "default", eager: true })

const sqlite = new DatabaseSync(":memory:")
for (const name of Object.keys(migrations).toSorted()) {
  sqlite.exec(migrations[name]!)
}
sqlite.exec("PRAGMA foreign_keys = ON")

/** D1 takes this many values in one statement. */
const mostValues = 100

function prepare(sql: string, values: SQLInputValue[] = []) {
  const run = () => {
    const results = sqlite.prepare(sql).all(...values)
    const { changes } = sqlite.prepare("SELECT changes() AS changes").get() as { changes: number }
    return { success: true, results, meta: { changes } }
  }
  return {
    bind(...next: SQLInputValue[]) {
      if (next.length > mostValues) {
        throw new Error(`D1 takes ${mostValues} values in one statement, and this one has ${next.length}.`)
      }
      return prepare(sql, next)
    },
    runNow: run,
    all: async () => run(),
    run: async () => run(),
    first: async () => run().results[0] ?? null,
    raw: async () => {
      const statement = sqlite.prepare(sql)
      statement.setReturnArrays(true)
      return statement.all(...values)
    }
  }
}

/** A D1 database, as far as Drizzle uses it. */
export const database = {
  prepare: (sql: string) => prepare(sql),
  /** There's one copy of it, so every session reads what was just written. */
  withSession: () => ({ ...database, getBookmark: () => null }),
  /** All of the statements or none, as D1 does it. */
  async batch(statements: ReturnType<typeof prepare>[]) {
    sqlite.exec("SAVEPOINT batch")
    try {
      return statements.map((statement) => statement.runNow())
    } catch (error) {
      sqlite.exec("ROLLBACK TO batch")
      throw error
    } finally {
      sqlite.exec("RELEASE batch")
    }
  }
}

interface StoredFile {
  bytes: ArrayBuffer
  httpMetadata: object | undefined
  uploaded: Date
}

let files = new Map<string, StoredFile>()

const head = async (key: string) => {
  const file = files.get(key)
  return file ? { key, size: file.bytes.byteLength, etag: key, ...file } : null
}

/** An R2 bucket. */
export const bucket = {
  head,
  async put(key: string, body: BodyInit, options?: { httpMetadata?: object }) {
    const bytes = await new Response(body).arrayBuffer()
    files.set(key, { bytes, httpMetadata: options?.httpMetadata, uploaded: new Date() })
    return head(key)
  },
  async get(key: string) {
    const file = await head(key)
    return file && { ...file, body: new Response(file.bytes).body }
  },
  delete: async (keys: string | string[]) => [keys].flat().forEach((key) => files.delete(key))
}

let savedFiles = files

/** Keeps what's there now, to come back to. */
export function saveAll(): void {
  sqlite.exec("SAVEPOINT saved")
  savedFiles = new Map(files)
}

/** Brings back what was there when it was saved. */
export function restoreAll(): void {
  sqlite.exec("ROLLBACK TO saved")
  files = new Map(savedFiles)
}
