import { refuseInput } from "./errors.js"

// A page cursor holds what the last row sorts by, so rows that share a time are never skipped or repeated.

/** Encodes the position after a row. */
export function encodeCursor(time: Date, id: string): string {
  return btoa(JSON.stringify([time.toISOString(), id]))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "")
}

/** Decodes a cursor from `encodeCursor`, or refuses it. */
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
  return refuseInput("That page cursor isn't valid.")
}
