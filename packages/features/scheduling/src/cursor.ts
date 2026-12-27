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

export const pageLimit = (limit: number | undefined) => Math.min(limit ?? pageSize, largestPage)
