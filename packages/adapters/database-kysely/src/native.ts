import { SqliteDialect } from "kysely"

/** The common synchronous statement API of node:sqlite and bun:sqlite. */
export interface NativeSqlite {
  close(): void
  prepare(sql: string): {
    columns?(): readonly unknown[]
    readonly columnNames?: readonly string[]
    all(...args: unknown[]): unknown[]
    run(...args: unknown[]): { changes: number | bigint; lastInsertRowid: number | bigint }
    iterate(...args: unknown[]): IterableIterator<unknown>
  }
}

export function nativeSqliteDialect(db: NativeSqlite): SqliteDialect {
  return new SqliteDialect({
    database: {
      close: () => db.close(),
      prepare(sql) {
        const stmt = db.prepare(sql)
        return {
          reader: (stmt.columns?.() ?? stmt.columnNames ?? []).length > 0,
          all: (params) => stmt.all(...params),
          run: (params) => stmt.run(...params),
          iterate: (params) => stmt.iterate(...params)
        }
      }
    }
  })
}
