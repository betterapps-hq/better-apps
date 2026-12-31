import type { AdapterDriver } from "./factory.js"
import type { DatabaseSchema, JoinOption, Row, TableSchema } from "./index.js"

// As in Better Auth, infer cardinality and direction from references. Resolve a page in batches
// so a driver without native relation support never needs one query per parent.
function referencesTo(table: TableSchema, target: string) {
  return Object.entries(table.fields).filter(([, field]) => field.references?.model === target)
}

export function planJoins(schema: DatabaseSchema, model: string, join: JoinOption) {
  const base = schema[model]
  if (!base) {
    throw new Error(`Unknown model "${model}".`)
  }
  return Object.entries(join)
    .filter(([, option]) => option !== false)
    .map(([key, option]) => {
      const table = Object.hasOwn(schema, key) && schema[key]
      if (!table) {
        throw new Error(`Unknown joined model "${key}".`)
      }
      if (key === "id" || key in base.fields || key in Object.prototype) {
        throw new Error(`Join "${key}" would overwrite a field.`)
      }
      const incoming = referencesTo(table, model)
      const reverse = incoming.length > 0
      const candidates = reverse ? incoming : referencesTo(base, key)
      if (candidates.length !== 1) {
        throw new Error(`Joining "${model}" to "${key}" requires exactly one reference.`)
      }
      const [name, field] = candidates[0]!
      const target = field.references!.field
      const unique =
        !reverse ||
        field.unique ||
        table.indexes?.some((index) => index.unique && index.fields.length === 1 && index.fields[0] === name)
      const requested = typeof option === "object" ? option.limit : undefined
      const limit = unique ? 1 : (requested ?? 100)
      if (!Number.isSafeInteger(limit) || limit < 0) {
        throw new RangeError("A join limit must be a non-negative integer.")
      }
      const foreign = field.fieldName ?? name
      const referenced = (reverse ? base : table).fields[target]?.fieldName ?? target
      return {
        key,
        table: table.modelName,
        from: reverse ? referenced : foreign,
        to: reverse ? foreign : referenced,
        unique,
        limit
      }
    })
}

export type ColumnJoin = ReturnType<typeof planJoins>[number]
export const joinedRows = Symbol("joined rows")
export type JoinedRow = Row & { [joinedRows]?: Row[][] }

export async function attachJoins(
  driver: AdapterDriver,
  joins: ColumnJoin[],
  rows: JoinedRow[],
  results: Row[],
  decode: (model: string, row: Row) => Promise<Row>
) {
  if (!rows.length) {
    return
  }
  if (rows[0]![joinedRows]) {
    await Promise.all(
      rows.map(async (row, i) => {
        for (const [j, { key, unique }] of joins.entries()) {
          const matches = await Promise.all(row[joinedRows]![j]!.map((item) => decode(key, item)))
          results[i]![key] = unique ? (matches[0] ?? null) : matches
        }
      })
    )
    return
  }
  await Promise.all(
    joins.map(async ({ key, table, from, to, unique, limit }) => {
      const values = [...new Set(rows.map((row) => row[from]).filter((value) => value !== undefined && value !== null))]
      const groups = new Map<unknown, Row[]>()
      for (let i = 0; limit > 0 && i < values.length; i += 500) {
        const page = values.slice(i, i + 500)
        const related = await driver.findMany({
          table,
          where: [{ type: "field", column: to, operator: "in", connector: "AND", mode: "sensitive", value: page }],
          sortBy: [],
          ...(page.length === 1 ? { limit } : {})
        })
        for (const row of related) {
          const group = groups.get(row[to]) ?? []
          if (group.length < limit) {
            group.push(await decode(key, row))
          }
          groups.set(row[to], group)
        }
      }
      for (const [i, row] of rows.entries()) {
        const group = groups.get(row[from])
        results[i]![key] = unique ? (group?.[0] ?? null) : (group ?? [])
      }
    })
  )
}
