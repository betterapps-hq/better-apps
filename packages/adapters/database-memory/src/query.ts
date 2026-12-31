import type { ColumnWhere, ColumnSort, Row } from "@better-apps/core/db/adapter"

export type Tables = Map<string, Map<unknown, Row>>

function compare(left: unknown, right: unknown) {
  if (left === right) {
    return 0
  }
  if (left === undefined || left === null) {
    return -1
  }
  if (right === undefined || right === null) {
    return 1
  }
  if (left < right) {
    return -1
  }
  return left > right ? 1 : 0
}

export function order(keys: ColumnSort[], a: Row, b: Row) {
  for (const { column, direction } of keys) {
    const result = compare(a[column], b[column])
    if (result) {
      return direction === "asc" ? result : -result
    }
  }
  return 0
}

type Predicate = (row: Row) => boolean

export function matches(tables: Tables, where: ColumnWhere[]): Predicate {
  function condition(w: ColumnWhere): Predicate {
    if (w.type === "anyOf") {
      const lists = w.lists.map((list) => matches(tables, list))
      return (row) => lists.some((test) => test(row))
    }
    if (w.type === "related") {
      const other = matches(tables, w.where)
      const values = new Set(
        Array.from(tables.get(w.table)!.values())
          .filter(other)
          .map((row) => row[w.relatedColumn])
      )
      return (row) => row[w.column] !== undefined && row[w.column] !== null && values.has(row[w.column])
    }
    if (w.type === "json") {
      return (row) => {
        const data = row[w.column] as Row | null
        return data !== undefined && data !== null && w.values.some((value) => value === data[w.path])
      }
    }
    const normalize = (value: unknown) => {
      if (value instanceof Date) {
        return value.getTime()
      }
      return w.mode === "insensitive" && typeof value === "string" ? value.toLowerCase() : value
    }
    const value = normalize(w.value)
    const values = Array.isArray(value) ? new Set(value.map(normalize)) : undefined
    return (row) => {
      const actual = normalize(row[w.column])
      if (actual === undefined || actual === null || value === undefined || value === null) {
        return w.operator === "eq"
          ? (actual === undefined || actual === null) && (value === undefined || value === null)
          : w.operator === "ne" && (value === undefined || value === null) && actual !== undefined && actual !== null
      }
      switch (w.operator) {
        case "eq":
          return actual === value
        case "ne":
          return actual !== value
        case "lt":
          return actual < value
        case "lte":
          return actual <= value
        case "gt":
          return actual > value
        case "gte":
          return actual >= value
        case "in":
          return values!.has(actual)
        case "not_in":
          return !values!.has(actual)
        case "contains":
          return String(actual).includes(String(value))
        case "starts_with":
          return String(actual).startsWith(String(value))
        case "ends_with":
          return String(actual).endsWith(String(value))
      }
    }
  }
  const all: Predicate[] = [],
    any: Predicate[] = []
  for (const w of where) {
    ;(w.connector === "OR" ? any : all).push(condition(w))
  }
  return (row) => all.every((test) => test(row)) && (!any.length || any.some((test) => test(row)))
}

export function rowsOf(tables: Tables, table: string, where: ColumnWhere[]) {
  const rows = tables.get(table)!
  const id = where.find(
    (w) =>
      w.type === "field" && w.column === "id" && w.mode === "sensitive" && w.connector === "AND" && w.operator === "eq"
  )
  if (id?.type === "field") {
    const row = rows.get(id.value)
    return row && matches(tables, where)(row) ? [row] : []
  }
  return Array.from(rows.values()).filter(matches(tables, where))
}

export function project(row: Row, select?: string[]) {
  return structuredClone(select?.length ? Object.fromEntries(select.map((key) => [key, row[key]])) : row)
}
