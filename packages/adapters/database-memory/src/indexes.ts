import type { ColumnWhere, ColumnSort, Row } from "@better-apps/core/db/adapter"
import { order } from "./query.js"

type Rows = Map<unknown, Row>
type Entry = { row: Row; position: number }

// A committed table is immutable. Writes publish a new Map, so stale indexes cannot survive a
// successful write and a rolled-back write cannot disturb the indexes of the previous snapshot.
const ordered = new WeakMap<Rows, Row[]>()
const references = new WeakMap<Rows, Map<string, Map<string, Entry[]>>>()
const ascending: ColumnSort[] = [{ column: "id", direction: "asc" }]

export function idPage(rows: Rows, sort: ColumnSort[], after: unknown[] | undefined, offset: number, limit: number) {
  let sorted = ordered.get(rows)
  if (!sorted) {
    sorted = Array.from(rows.values()).sort((a, b) => order(ascending, a, b))
    ordered.set(rows, sorted)
  }
  const descending = sort[0]!.direction === "desc"
  const length = sorted.length
  let start = 0
  if (after) {
    const cursor = { id: after[0] }
    let end = length
    while (start < end) {
      const mid = Math.floor((start + end) / 2)
      const row = sorted[descending ? length - 1 - mid : mid]!
      if (order(sort, row, cursor) <= 0) {
        start = mid + 1
      } else {
        end = mid
      }
    }
  }
  start += offset
  if (!descending) {
    return sorted.slice(start, start + limit)
  }
  const end = Math.max(0, length - start)
  return sorted.slice(Math.max(0, end - limit), end).reverse()
}

/** Preserve scan order even when IN keys are repeated or given in another order. */
export function byReference(rows: Rows, where: ColumnWhere[], indexed: (column: string) => boolean) {
  const field = where[0]
  if (
    where.length !== 1 ||
    field?.type !== "field" ||
    field.operator !== "in" ||
    field.mode !== "sensitive" ||
    !indexed(field.column) ||
    !Array.isArray(field.value) ||
    !field.value.every((v) => typeof v === "string")
  ) {
    return
  }

  let columns = references.get(rows)
  if (!columns) {
    columns = new Map()
    references.set(rows, columns)
  }
  let groups = columns.get(field.column)
  if (!groups) {
    groups = new Map()
    columns.set(field.column, groups)
    let position = 0
    for (const row of rows.values()) {
      const value = row[field.column]
      if (typeof value !== "string") {
        continue
      }
      const group = groups.get(value) ?? []
      group.push({ row, position: position++ })
      groups.set(value, group)
    }
  }
  return Array.from(new Set(field.value))
    .flatMap((value) => groups.get(value) ?? [])
    .sort((a, b) => a.position - b.position)
    .map((entry) => entry.row)
}
