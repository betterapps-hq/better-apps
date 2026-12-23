// Keeps a letter's text in its room's own SQLite database, as the updates that made it.

/** The parts of a Durable Object's storage the text needs. */
export interface TextStorage {
  sql: { exec(query: string, ...values: unknown[]): Iterable<Record<string, unknown>> }
  /** Runs all of `work` or none of it. */
  transactionSync(work: () => void): void
}

/** The most bytes in one row. SQLite in a Durable Object takes up to 2 MB. */
const rowBytes = 1_000_000

function join(parts: readonly Uint8Array[]): Uint8Array {
  const whole = new Uint8Array(parts.reduce((total, part) => total + part.length, 0))
  let end = 0
  for (const part of parts) {
    whole.set(part, end)
    end += part.length
  }
  return whole
}

export function createTextStore(storage: TextStorage) {
  const { sql } = storage
  sql.exec(
    "CREATE TABLE IF NOT EXISTS parts (id INTEGER PRIMARY KEY AUTOINCREMENT, update_id INTEGER NOT NULL, bytes BLOB NOT NULL)"
  )

  const insert = (update: Uint8Array) => {
    const [{ last } = { last: null }] = sql.exec("SELECT max(update_id) AS last FROM parts")
    const id = Number(last ?? 0) + 1
    for (let start = 0; start < update.length; start += rowBytes) {
      sql.exec("INSERT INTO parts (update_id, bytes) VALUES (?, ?)", id, update.slice(start, start + rowBytes))
    }
  }

  return {
    /** Every saved update, oldest first. */
    load(): Uint8Array[] {
      const updates = new Map<unknown, Uint8Array[]>()
      for (const { update_id: id, bytes } of sql.exec("SELECT update_id, bytes FROM parts ORDER BY id")) {
        const part = new Uint8Array(bytes as ArrayBuffer)
        updates.set(id, [...(updates.get(id) ?? []), part])
      }
      return [...updates.values()].map(join)
    },
    add(update: Uint8Array): void {
      storage.transactionSync(() => insert(update))
    },
    /** Puts one update that holds the whole text in place of all the others. */
    replaceAll(update: Uint8Array): void {
      storage.transactionSync(() => {
        sql.exec("DELETE FROM parts")
        insert(update)
      })
    }
  }
}
