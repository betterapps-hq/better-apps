import { refuseInput } from "./errors.js"

// A page cursor holds what the last row sorts by, so rows that share a time are never skipped or repeated.

function encodeCursor({ createdAt, id }: { createdAt: Date; id: string }): string {
  return btoa(JSON.stringify([createdAt.toISOString(), id]))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "")
}

/** The position a cursor stands for, or a refusal. */
export function decodeCursor(cursor: string): { createdAt: Date; id: string } {
  try {
    const parts: unknown = JSON.parse(atob(cursor.replace(/-/g, "+").replace(/_/g, "/")))
    if (Array.isArray(parts)) {
      const [time, id]: unknown[] = parts
      const createdAt = new Date(String(time))
      if (typeof time === "string" && typeof id === "string" && !Number.isNaN(createdAt.getTime())) {
        return { createdAt, id }
      }
    }
  } catch {
    // Reported below.
  }
  return refuseInput("That page cursor isn't valid.", ["cursor"])
}

/** Splits a page from the one row more that was read to see whether there's another page. */
export function toPage<Row extends { id: string; createdAt: Date }>(
  rows: readonly Row[],
  limit: number
): { page: Row[]; cursor: string | null } {
  const page = rows.slice(0, limit)
  const last = page.at(-1)
  return { page, cursor: rows.length > limit && last ? encodeCursor(last) : null }
}
