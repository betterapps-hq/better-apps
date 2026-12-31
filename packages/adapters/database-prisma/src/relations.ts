import { joinedRows, type DatabaseSchema, type Row, type AdapterDriver } from "@better-apps/core/db/adapter"

type ClientModel = { fields: { name: string; kind: string; type: string; relationName?: string }[] }
type Delegate = { findMany(args: Row): Promise<Row[]> }
const title = (name: string) => name[0]!.toUpperCase() + name.slice(1)

/** Let Prisma load declared relations for simple reads. Advanced predicates use the SQL planner. */
export function readRelations(
  client: object,
  input: Parameters<AdapterDriver["findMany"]>[0],
  schema: DatabaseSchema,
  nativeLists: boolean
) {
  const { table, where, select, sortBy, offset, limit, joins = [] } = input
  if (input.after || input.matchAny || input.distinct || !("_runtimeDataModel" in client)) {
    return
  }
  // Prisma normalizes nullable scalar lists to []. Preserve NULL with the SQL projection.
  if (
    nativeLists &&
    Object.values(schema).some((t) => {
      const parent = t.modelName === table
      if (!parent && !joins.some((join) => join.table === t.modelName)) {
        return false
      }
      return Object.entries(t.fields).some(
        ([name, field]) =>
          field.required === false &&
          (field.type === "string[]" || field.type === "number[]") &&
          (!parent || !select?.length || select.includes(field.fieldName ?? name))
      )
    })
  ) {
    return
  }
  const meta = client._runtimeDataModel as { models?: Record<string, ClientModel> }
  const model = meta.models?.[title(table)]
  if (!model) {
    return
  }
  const conditions: Row[] = []
  for (const w of where) {
    if (
      w.type !== "field" ||
      w.column !== "id" ||
      w.operator !== "eq" ||
      w.connector !== "AND" ||
      w.mode !== "sensitive" ||
      typeof w.value !== "string"
    ) {
      return
    }
    conditions.push({ id: w.value })
  }
  function fields(name: string) {
    const entry = Object.values(schema).find((t) => t.modelName === name)!
    const columns = new Map([
      ["id", "id"],
      ...Object.entries(entry.fields).map(([k, f]) => [f.fieldName ?? k, k] as const)
    ])
    const json = new Set(meta.models?.[title(name)]?.fields.filter((f) => f.type === "Json").map((f) => f.name))
    function rowOf(row: Row) {
      const result: Row = Object.create(null)
      for (const [key, field] of columns) {
        if (!Object.hasOwn(row, field)) {
          continue
        }
        const value = row[field]
        // Non-PostgreSQL storage decodes strings once more in the factory. SQL Server's
        // JSON fields are already text and appear in Prisma as String.
        result[key] = !nativeLists && typeof value === "string" && json.has(field) ? JSON.stringify(value) : value
      }
      return result
    }
    return { columns, rowOf }
  }
  const { columns, rowOf } = fields(table)
  const selection: Row = Object.fromEntries(
    (select?.length ? select : [...columns.keys()]).map((key) => [columns.get(key)!, true])
  )
  const links: { field: string; rowOf: (row: Row) => Row }[] = []
  for (const join of joins) {
    const relations = model.fields.filter((f) => f.kind === "object" && f.type === title(join.table))
    if (relations.length !== 1) {
      return
    }
    const field = relations[0]!.name
    const child = fields(join.table)
    links.push({ field, rowOf: child.rowOf })
    if (join.limit) {
      selection[field] = {
        select: Object.fromEntries([...child.columns.values()].map((k) => [k, true])),
        ...(!join.unique ? { take: join.limit } : {})
      }
    }
  }
  const delegate = (client as Record<string, Delegate>)[table[0]!.toLowerCase() + table.slice(1)]!
  return delegate
    .findMany({
      select: selection,
      where: { AND: conditions },
      orderBy: sortBy.map((s) => ({ [columns.get(s.column)!]: s.direction })),
      take: limit,
      skip: offset
    })
    .then((rows) =>
      rows.map((row) => {
        const children = links.map((link) => {
          const value = row[link.field]
          if (!value) {
            return []
          }
          const matches: Row[] = Array.isArray(value) ? value : [value as Row]
          return matches.map(link.rowOf)
        })
        return Object.assign(rowOf(row), { [joinedRows]: children })
      })
    )
}
