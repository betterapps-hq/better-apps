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
    return new Map([["id", "id"], ...Object.entries(entry.fields).map(([k, f]) => [f.fieldName ?? k, k] as const)])
  }
  const columns = fields(table)
  function rowOf(row: Row, keys: Map<string, string>) {
    return Object.fromEntries(
      [...keys].filter(([, name]) => Object.hasOwn(row, name)).map(([key, name]) => [key, row[name]])
    )
  }
  const selection: Row = Object.fromEntries(
    (select?.length ? select : [...columns.keys()]).map((key) => [columns.get(key)!, true])
  )
  const links: { field: string; columns: Map<string, string> }[] = []
  for (const join of joins) {
    const relations = model.fields.filter((f) => f.kind === "object" && f.type === title(join.table))
    if (relations.length !== 1) {
      return
    }
    const field = relations[0]!.name
    const keys = fields(join.table)
    links.push({ field, columns: keys })
    if (join.limit) {
      selection[field] = {
        select: Object.fromEntries([...keys.values()].map((k) => [k, true])),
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
          return matches.map((child) => rowOf(child, link.columns))
        })
        return Object.assign(rowOf(row, columns), { [joinedRows]: children })
      })
    )
}
