import type { Row } from "./database.js"
import { jsonInsertBatches } from "./json-inserts.js"
import type { FieldAttribute } from "./schema.js"

function storage(field: FieldAttribute) {
  switch (field.type) {
    case "date":
      return "datetime2(3)"
    case "boolean":
      return "bit"
    case "number":
      return field.bigint ? "bigint" : "int"
    default:
      return "nvarchar(max)"
  }
}

/** Match the SQL generator. Array positions keep schema names out of JSON paths. */
export function sqlServerInserts(
  fields: Record<string, FieldAttribute>,
  names: string[],
  data: Row[],
  column: (name: string) => string
) {
  const types = new Map(Object.entries(fields).map(([name, field]) => [field.fieldName ?? name, storage(field)]))
  types.set("id", "nvarchar(max)")
  const columns = names.map((name) => ({ name, type: types.get(name)! }))
  const batches = jsonInsertBatches(
    data,
    (row) => {
      const values: unknown[] = []
      for (const { name, type } of columns) {
        const value = row[name]
        // A missing column needs DEFAULT. An explicit null must stay null.
        if (!Object.hasOwn(row, name) || value === undefined) {
          return
        }
        if (value === null) {
          values.push(null)
        } else if (type === "datetime2(3)" && value instanceof Date) {
          values.push(value.toISOString().slice(0, -1))
        } else if (type === "nvarchar(max)" && typeof value === "string") {
          values.push(value)
        } else if (type === "bigint" && typeof value === "bigint") {
          values.push(String(value))
        } else if ((type === "int" || type === "bigint" || type === "bit") && Number.isSafeInteger(value)) {
          values.push(value)
        } else {
          return
        }
      }
      return values
    },
    1000
  )
  if (!batches) {
    return
  }
  const layout = columns.map(({ name, type }, i) => `${column(name)} ${type} 'strict $[${i}]'`).join(",")
  return { batches, layout }
}
