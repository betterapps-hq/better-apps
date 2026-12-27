import { listSize } from "./engine.js"
import { refuseInput } from "./errors.js"
import { largestPage, pageSize } from "./limits.js"

// A page cursor holds what the last row sorts by, so rows that share a time are never skipped or repeated.

export function encodeCursor(time: Date, id: string): string {
  return btoa(JSON.stringify([time.toISOString(), id]))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "")
}

/** The position a cursor stands for, or a refusal. */
export function decodeCursor(cursor: string): { time: Date; id: string } {
  try {
    const parts: unknown = JSON.parse(atob(cursor.replace(/-/g, "+").replace(/_/g, "/")))
    if (Array.isArray(parts)) {
      const [time, id]: unknown[] = parts
      const date = new Date(String(time))
      if (typeof time === "string" && typeof id === "string" && !Number.isNaN(date.getTime())) {
        return { time: date, id }
      }
    }
  } catch {
    // Reported below.
  }
  return refuseInput("That page cursor isn't valid.", ["cursor"])
}

/** Splits a page from the one row more that was read to see whether there's another page. */
export function toPage<Row extends { id: string }>(
  rows: readonly Row[],
  limit: number | undefined,
  timeOf: (row: Row) => Date
): { page: Row[]; cursor: string | null } {
  const size = pageLimit(limit)
  const page = rows.slice(0, size)
  const last = page.at(-1)
  return { page, cursor: rows.length > size && last ? encodeCursor(timeOf(last), last.id) : null }
}

type Position = ReturnType<typeof decodeCursor>

type Filling<Row, Shown> = {
  /** Reads some rows in the list's order, from its start or after a position. */
  read: (after: Position | undefined, count: number) => Promise<readonly Row[]>
  /** What the list has for each row, or `null` for one that the caller isn't told belongs in it. */
  show: (rows: readonly Row[]) => Promise<readonly (Shown | null)[]>
  timeOf: (row: Row) => Date
  cursor: string | undefined
  limit: number | undefined
}

/**
 * Fills a page with what the caller can be told. A cursor says which row it's about and when that is, and having one
 * says that there's more. So this reads on past what's left out, and goes only by what they get.
 */
export async function fillPage<Row extends { id: string }, Shown>({
  read,
  show,
  timeOf,
  cursor,
  limit
}: Filling<Row, Shown>): Promise<{ page: Shown[]; cursor: string | null }> {
  const found: { id: string; time: Date; shown: Shown }[] = []
  let after = cursor === undefined ? undefined : decodeCursor(cursor)
  let count = pageLimit(limit) + 1
  let isLast = false
  while (!isLast && found.length <= pageLimit(limit)) {
    const rows = (await read(after, count)).map((row) => ({ row, id: row.id, time: timeOf(row) }))
    const shown = await show(rows.map(({ row }) => row))
    found.push(...rows.flatMap(({ id, time }, index) => (shown[index] ? [{ id, time, shown: shown[index] }] : [])))
    isLast = rows.length < count
    after = rows.at(-1)
    // Where a lot is left out, more of it is likely to follow. Reading further each time takes few queries.
    count = Math.min(Math.max(count, largestPage) * 4, listSize)
  }
  const { page, cursor: next } = toPage(found, limit, ({ time }) => time)
  return { page: page.map(({ shown }) => shown), cursor: next }
}

export const pageLimit = (limit: number | undefined) => Math.min(limit ?? pageSize, largestPage)
