// Void's test environment asks a separate process for each query, which takes a minute for all of the sample studio. These
// stand in for its database and its files, on the SQLite that D1 is made of and with the app's own migrations.
import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { DatabaseSync, type SQLInputValue } from "node:sqlite"

const migrations = path.join(import.meta.dirname, "../db/migrations")

/** A D1 database in memory, with the app's tables. */
function openDatabase() {
  const sqlite = new DatabaseSync(":memory:")
  for (const file of readdirSync(migrations)
    .filter((name) => name.endsWith(".sql"))
    .toSorted()) {
    sqlite.exec(readFileSync(path.join(migrations, file), "utf8"))
  }

  const prepare = (sql: string, params: SQLInputValue[] = []) => {
    const run = () => {
      const results = sqlite.prepare(sql).all(...params)
      const { changes } = sqlite.prepare("SELECT changes() AS changes").get() as { changes: number }
      return { success: true, results, meta: { changes } }
    }
    return {
      bind: (...next: SQLInputValue[]) => prepare(sql, next),
      runNow: run,
      all: async () => run(),
      run: async () => run(),
      first: async () => run().results[0] ?? null,
      raw: async () => {
        const statement = sqlite.prepare(sql)
        statement.setReturnArrays(true)
        return statement.all(...params)
      }
    }
  }

  const database = {
    prepare: (sql: string) => prepare(sql),
    /** There's one copy of it, so every session reads what was just written. */
    withSession: () => ({ ...database, getBookmark: () => null }),
    /** All of the statements or none, as D1 does it. */
    async batch(statements: ReturnType<typeof prepare>[]) {
      sqlite.exec("BEGIN")
      try {
        const results = statements.map((statement) => statement.runNow())
        sqlite.exec("COMMIT")
        return results
      } catch (error) {
        sqlite.exec("ROLLBACK")
        throw error
      }
    }
  }
  return database
}

/** An R2 bucket in memory. */
function openBucket() {
  const files = new Map<string, { bytes: ArrayBuffer; httpMetadata: object | undefined; uploaded: Date }>()
  const head = async (key: string) => {
    const file = files.get(key)
    return file ? { key, size: file.bytes.byteLength, etag: key, ...file } : null
  }
  return {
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
}

export const fastBindings = () => ({ DB: openDatabase(), STORAGE: openBucket() })
