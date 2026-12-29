import { refuseInput } from "./errors.js"

// A page cursor holds what the last row sorts by, so rows that share a time are never skipped or repeated.

/** What a list sorts by, before the id. */
type TimeField = "createdAt" | "startTime"

export function encodeCursor(time: Date, ...ids: readonly string[]): string {
  return btoa(JSON.stringify([time.toISOString(), ...ids]))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "")
}

/** Where a page starts: after the row with this time and id. A second id is for a page that ends inside a row's own list. */
export type Start = { time: Date; id: string; innerId?: string | undefined }

/** Reads a cursor. One that has a second id is refused unless `canHaveInner` says that this list makes them. */
export function decodeCursor(cursor: string, { canHaveInner = false } = {}): Start {
  try {
    const parts: unknown = JSON.parse(atob(cursor.replace(/-/g, "+").replace(/_/g, "/")))
    if (Array.isArray(parts)) {
      const [text, id, innerId]: unknown[] = parts
      const time = new Date(String(text))
      const hasInner = canHaveInner && parts.length === 3 && typeof innerId === "string"
      const isWhole = typeof text === "string" && typeof id === "string" && (parts.length === 2 || hasInner)
      if (isWhole && !Number.isNaN(time.getTime())) {
        return { time, id, ...(hasInner && { innerId }) }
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
