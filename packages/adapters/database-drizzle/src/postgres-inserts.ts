import type { Row } from "@better-apps/core"
import { jsonInsertBatches } from "@better-apps/core/db/sql"
import { getTableColumns, isSQLWrapper, sql, type Column, type Table } from "drizzle-orm"

const supported = new Set([
  "PgText",
  "PgInteger",
  "PgBigInt53",
  "PgBigInt64",
  "PgBoolean",
  "PgTimestamp",
  "PgTimestampString",
  "PgJson",
  "PgJsonb"
])

function supportedColumn(column: Column) {
  if (column.generated || column.generatedIdentity || column.keyAsName) {
    return false
  }
  if (column.columnType !== "PgArray") {
    return supported.has(column.columnType)
  }
  const base = (column as Column & { baseColumn: Column }).baseColumn
  return base.columnType === "PgText" || base.columnType === "PgInteger"
}

/** Only pack the stock column encodings. A custom driver mapping must still go through Drizzle. */
export function postgresInserts(table: Table, data: readonly Row[]) {
  const columns = Object.entries(getTableColumns(table))
  if (!columns.every(([, column]) => supportedColumn(column))) {
    return
  }
  const batches = jsonInsertBatches(
    data,
    (row) => {
      const encoded: Row = Object.create(null)
      for (const [key, column] of columns) {
        const value = row[key]
        // populate_recordset treats missing values as NULL, so it cannot express a per-row DEFAULT.
        if (value === undefined && (column.hasDefault || column.onUpdateFn)) {
          return
        }
        if (value === undefined || value === null) {
          continue
        }
        if (isSQLWrapper(value) || (value instanceof Date && !Number.isFinite(value.getTime()))) {
          return
        }
        if (column.dataType === "json") {
          encoded[column.name] = value
        } else if (column.columnType === "PgArray") {
          if (!Array.isArray(value) || !value.every((item) => typeof item === "string" || Number.isSafeInteger(item))) {
            return
          }
          encoded[column.name] = value
        } else if (column.columnType === "PgBigInt64" && typeof value === "bigint") {
          encoded[column.name] = String(value)
        } else if (
          typeof value === "string" ||
          typeof value === "boolean" ||
          Number.isSafeInteger(value) ||
          value instanceof Date
        ) {
          encoded[column.name] = value
        } else {
          return
        }
      }
      return encoded
    },
    10000
  )
  if (!batches) {
    return
  }
  // Project in Drizzle's insert order even if a migration put the physical columns in another order.
  const names = sql.join(
    columns.map(([, column]) => sql.identifier(column.name)),
    sql`, `
  )
  return batches.map((payload) => sql`select ${names} from json_populate_recordset(null::${table}, ${payload}::json)`)
}
