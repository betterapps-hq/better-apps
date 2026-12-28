import { refuseInput } from "./errors.js"

// A page cursor holds what the last row sorts by, so rows that share a time are never skipped or repeated.

/** What a list sorts by, before the id. */
type TimeField = "createdAt" | "startTime"

function encodeCursor(time: Date, id: string): string {
  return btoa(JSON.stringify([time.toISOString(), id]))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "")
}

function decodeCursor(cursor: string): { time: Date; id: string } {
  try {
    const parts: unknown = JSON.parse(atob(cursor.replace(/-/g, "+").replace(/_/g, "/")))
    if (Array.isArray(parts)) {
      const [text, id]: unknown[] = parts
      const time = new Date(String(text))
      if (typeof text === "string" && typeof id === "string" && !Number.isNaN(time.getTime())) {
        return { time, id }
      }
    }
  } catch {
    // Reported below.
  }
  return refuseInput("That page cursor isn't valid.", ["cursor"])
}

/** Which page to read: sorted by a time and then by `id`, from a cursor on, with one row more to see if there's another. */
export function toPageQuery(
  field: TimeField,
  { direction, cursor, limit }: { direction: "asc" | "desc"; cursor: string | undefined; limit: number }
) {
  const start = cursor === undefined ? null : decodeCursor(cursor)
  return {
    sortBy: [
      { field, direction },
      { field: "id", direction }
    ],
    limit: limit + 1,
    ...(start && { after: { [field]: start.time, id: start.id } })
  }
}

/** Splits a page from the one row more that was read. */
export function toPage<Field extends TimeField, Row extends { id: string } & Record<Field, Date>>(
  field: Field,
  rows: readonly Row[],
  limit: number
): { page: Row[]; cursor: string | null } {
  const page = rows.slice(0, limit)
  const last = page.at(-1)
  return { page, cursor: rows.length > limit && last ? encodeCursor(last[field], last.id) : null }
}
