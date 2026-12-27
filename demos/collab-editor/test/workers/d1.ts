// A D1 database in memory, on Node's own SQLite. It has what `drizzle-orm/d1` asks of a D1 binding, and D1's limit on how
// many values a query takes.
import { readdirSync, readFileSync } from "node:fs"
import { DatabaseSync, type SQLInputValue } from "node:sqlite"
import { fileURLToPath } from "node:url"

const mostValues = 100
const migrations = fileURLToPath(new URL("../../db/migrations/", import.meta.url))

const schema = readdirSync(migrations)
  .filter((name) => name.endsWith(".sql"))
  .toSorted()
  .map((name) => readFileSync(`${migrations}${name}`, "utf8"))
  .join("\n")

type Row = Record<string, SQLInputValue>

export interface Answer {
  success: true
  results: Row[]
  meta: { changes: number }
}

/** A query with its values, as D1 gives it. */
export interface PreparedQuery {
  bind(...values: SQLInputValue[]): PreparedQuery
  now(): Answer
  run(): Promise<Answer>
  all(): Promise<Answer>
  raw(): Promise<unknown[]>
}

class Statement implements PreparedQuery {
  readonly #sqlite: DatabaseSync
  readonly #query: string
  readonly #values: SQLInputValue[]

  constructor(sqlite: DatabaseSync, query: string, values: SQLInputValue[] = []) {
    this.#sqlite = sqlite
    this.#query = query
    this.#values = values
  }

  bind(...values: SQLInputValue[]): Statement {
    if (values.length > mostValues) {
      throw new Error(`D1_ERROR: too many SQL variables: ${values.length}`)
    }
    return new Statement(this.#sqlite, this.#query, values)
  }

  now(): Answer {
    const statement = this.#sqlite.prepare(this.#query)
    const results = statement.all(...this.#values) as Row[]
    const { changes } = this.#sqlite.prepare("SELECT changes() AS changes").get() as { changes: number }
    return { success: true, results, meta: { changes } }
  }

  async run() {
    return this.now()
  }

  async all() {
    return this.now()
  }

  async raw(): Promise<unknown[]> {
    const statement = this.#sqlite.prepare(this.#query)
    statement.setReturnArrays(true)
    return statement.all(...this.#values)
  }
}

/** An empty database with the app's migrations, or a copy of another one. */
export function createD1(from?: { sqlite: DatabaseSync }) {
  const sqlite = new DatabaseSync(":memory:")
  sqlite.exec(schema)
  if (from) {
    sqlite.exec("PRAGMA foreign_keys = OFF")
    const tables = from.sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as {
      name: string
    }[]
    for (const { name } of tables) {
      for (const row of from.sqlite.prepare(`SELECT * FROM "${name}"`).all() as Row[]) {
        const columns = Object.keys(row)
        sqlite
          .prepare(
            `INSERT INTO "${name}" (${columns.map((column) => `"${column}"`).join()}) VALUES (${columns.map(() => "?").join()})`
          )
          .run(...Object.values(row))
      }
    }
    sqlite.exec("PRAGMA foreign_keys = ON")
  }
  const session = {
    prepare: (query: string): PreparedQuery => new Statement(sqlite, query),
    /** Runs all of them or none. */
    async batch(statements: PreparedQuery[]) {
      sqlite.exec("BEGIN")
      try {
        const results = statements.map((statement) => statement.now())
        sqlite.exec("COMMIT")
        return results
      } catch (error) {
        sqlite.exec("ROLLBACK")
        throw error
      }
    },
    getBookmark: () => null
  }
  return { ...session, sqlite, withSession: () => session }
}
