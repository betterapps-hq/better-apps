import { toSnakeCase, type ColumnWhere, type AdapterDriver, type Row } from "@better-apps/core/db/adapter"

type Read = Parameters<AdapterDriver["findMany"]>[0]
export const key = (column: string) => (column === "id" ? "_id" : toSnakeCase(column))
const ref = (column: string) => "$" + key(column)
const literal = (value: unknown): unknown => {
  if (value instanceof Date) {
    return { $date: value.toISOString() }
  }
  if (typeof value === "bigint") {
    return { $numberLong: String(value) }
  }
  return Array.isArray(value) ? value.map(literal) : value
}
const operators = { eq: "$eq", ne: "$ne", gt: "$gt", gte: "$gte", lt: "$lt", lte: "$lte", in: "$in", not_in: "$nin" }
const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
function comparison(w: Extract<ColumnWhere, { type: "field" }>): Row {
  const { operator, value, mode } = w
  const pattern = operator === "contains" || operator === "starts_with" || operator === "ends_with"
  if (
    mode === "insensitive" &&
    typeof value === "string" &&
    (operator === "gt" || operator === "gte" || operator === "lt" || operator === "lte")
  ) {
    const field = ref(w.column)
    // Compare the sign, excluding missing and null fields even for a less-than predicate.
    return {
      $expr: {
        $cond: [
          { $eq: [{ $type: field }, "string"] },
          { [operators[operator]]: [{ $strcasecmp: [field, { $literal: value }] }, 0] },
          false
        ]
      }
    }
  }
  if (
    pattern ||
    (mode === "insensitive" &&
      (operator === "eq" || operator === "ne" || operator === "in" || operator === "not_in") &&
      (typeof value === "string" || (Array.isArray(value) && value.every((v) => typeof v === "string"))))
  ) {
    const values = Array.isArray(value) ? value : [value]
    const start = operator === "contains" || operator === "ends_with" ? "" : "^"
    const end = operator === "contains" || operator === "starts_with" ? "" : "$"
    const matches = values.map((v) => ({
      [key(w.column)]: { $regex: start + escape(String(v)) + end, $options: mode === "insensitive" ? "i" : "" }
    }))
    if (!matches.length) {
      return operator === "not_in" ? {} : { $expr: false }
    }
    return operator === "ne" || operator === "not_in" ? { $nor: matches } : { $or: matches }
  }
  return { [key(w.column)]: { [operators[operator]]: literal(value) } }
}

/** Match against the physical documents. Related filters stay in the same server-side pipeline. */
export function filtered(where: ColumnWhere[], matchAny?: ColumnWhere[][]) {
  const pipeline: Row[] = []
  function any(lists: ColumnWhere[][]): Row {
    return lists.length ? { $or: lists.map(filter) } : { $expr: false }
  }
  function clause(w: ColumnWhere): Row {
    if (w.type === "anyOf") {
      return any(w.lists)
    }
    if (w.type === "field") {
      return comparison(w)
    }
    if (w.type === "json") {
      const input = ref(w.column)
      return {
        $expr: {
          $cond: [
            { $eq: [{ $type: input }, "object"] },
            { $in: [{ $getField: { field: { $literal: w.path }, input } }, { $literal: w.values }] },
            false
          ]
        }
      }
    }
    const as = "__match" + pipeline.length
    pipeline.push({
      $lookup: {
        from: toSnakeCase(w.table),
        localField: key(w.column),
        foreignField: key(w.relatedColumn),
        pipeline: [...filtered(w.where), { $limit: 1 }, { $project: { _id: 1 } }],
        as
      }
    })
    return { [as + ".0"]: { $exists: true } }
  }
  function filter(list: ColumnWhere[]): Row {
    const all = list.filter((w) => w.connector === "AND").map(clause)
    const or = list.filter((w) => w.connector === "OR").map(clause)
    if (or.length) {
      all.push({ $or: or })
    }
    return all.length ? { $and: all } : {}
  }
  if (where.length) {
    pipeline.push({ $match: filter(where) })
  }
  if (matchAny) {
    pipeline.push({ $match: any(matchAny) })
  }
  return pipeline
}

/** Evaluate every counter against the original document. Values supplied by the caller are never expressions. */
export function incrementPipeline(set: Row, increment: Record<string, number>, bigints: ReadonlySet<string>) {
  const changes: Row = Object.fromEntries(
    Object.entries(set).map(([column, value]) => [key(column), { $literal: literal(value) }])
  )
  for (const [column, delta] of Object.entries(increment)) {
    const amount = bigints.has(column) ? literal(BigInt(delta)) : delta
    changes[key(column)] = { $add: [{ $ifNull: [ref(column), 0] }, amount] }
  }
  return [{ $set: changes }]
}

export function selection({ where, matchAny, sortBy, distinct, after, offset, limit, select, joins = [] }: Read) {
  const stages = filtered(where, matchAny)
  const order = { $sort: Object.fromEntries(sortBy.map((s) => [key(s.column), s.direction === "asc" ? 1 : -1])) }
  if (distinct) {
    if (sortBy.length) {
      stages.push(order)
    }
    stages.push(
      {
        $group: {
          _id: { $cond: [{ $eq: [{ $ifNull: [ref(distinct), null] }, null] }, { id: "$_id" }, { key: ref(distinct) }] },
          row: { $first: "$$ROOT" }
        }
      },
      { $replaceWith: "$row" }
    )
  }
  if (after) {
    stages.push({
      $match: {
        $or: sortBy.map(({ column, direction }, i) => ({
          ...Object.fromEntries(sortBy.slice(0, i).map((s, j) => [key(s.column), { $eq: literal(after[j]) }])),
          [key(column)]: { [direction === "asc" ? "$gt" : "$lt"]: literal(after[i]) }
        }))
      }
    })
  }
  if (sortBy.length) {
    stages.push(order)
  }
  if (offset) {
    stages.push({ $skip: offset })
  }
  if (limit) {
    stages.push({ $limit: limit })
  }
  for (const [i, join] of joins.entries()) {
    if (!join.limit) {
      continue
    }
    stages.push({
      $lookup: {
        from: toSnakeCase(join.table),
        localField: key(join.from),
        foreignField: key(join.to),
        pipeline: [{ $limit: join.limit }],
        as: "__relation_" + i
      }
    })
  }
  if (select?.length) {
    stages.push({
      $project: {
        _id: 0,
        ...Object.fromEntries(joins.map((_, i) => ["__relation_" + i, 1])),
        ...Object.fromEntries(select.map((column) => [key(column), 1]))
      }
    })
  }
  return stages
}
