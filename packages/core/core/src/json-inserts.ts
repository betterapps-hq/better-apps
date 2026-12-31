import type { Row } from "./database.js"

/**
 * Pack a bulk insert into bound JSON arrays. Return undefined for small inserts or if any row
 * requires the driver's regular encoding. No statement runs until the entire input is checked.
 */
export function jsonInsertBatches(
  rows: readonly Row[],
  encode: (row: Row) => Row | unknown[] | undefined,
  maxRows: number
): string[] | undefined {
  if (rows.length < 30) {
    return
  }
  // At most three UTF-8 bytes per UTF-16 code unit. Keep each parameter under 2 MB.
  const maxLength = 600_000
  const batches: string[] = []
  let parts: string[] = []
  let length = 2
  for (const row of rows) {
    const encoded = encode(row)
    if (!encoded) {
      return
    }
    const text = JSON.stringify(encoded)
    if (text.length + 2 > maxLength) {
      return
    }
    if (parts.length && (parts.length >= maxRows || length + text.length > maxLength)) {
      batches.push("[" + parts.join(",") + "]")
      parts = []
      length = 2
    }
    parts.push(text)
    length += text.length + 1
  }
  batches.push("[" + parts.join(",") + "]")
  return batches
}
