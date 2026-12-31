import type { AdapterDriver, ColumnWrite, DatabaseSchema, Row, WriteResult } from "@better-apps/core/db/adapter"
import { byReference, idPage } from "./indexes.js"
import { matches, order, project, rowsOf, type Tables } from "./query.js"

export function createDriver(schema: DatabaseSchema): AdapterDriver {
  const models = Object.values(schema)
  const tables: Tables = new Map(models.map((t) => [t.modelName, new Map()]))
  const fields = models.flatMap((t) =>
    Object.entries(t.fields).map(([name, field]) => ({ table: t.modelName, column: field.fieldName ?? name, field }))
  )
  const references = fields.flatMap(({ table, column, field }) => {
    if (!field.references) {
      return []
    }
    const { model, field: key, onDelete } = field.references
    const target = schema[model]!
    return [{ table, column, to: target.modelName, key: target.fields[key]?.fieldName ?? key, onDelete, field }]
  })
  const keys = models.flatMap((t) =>
    (t.indexes ?? [])
      .filter((index) => index.unique)
      .map((index) => ({ table: t.modelName, columns: index.fields.map((name) => t.fields[name]?.fieldName ?? name) }))
  )
  for (const { table, column, field } of fields) {
    if (field.unique) {
      keys.push({ table, columns: [column] })
    }
  }

  function validate(state: Tables, changed: Set<string>) {
    for (const { table, columns } of keys) {
      if (!changed.has(table)) {
        continue
      }
      const seen = new Set<string>()
      for (const row of state.get(table)!.values()) {
        const values = columns.map((column) => row[column])
        if (values.some((v) => v === undefined || v === null)) {
          continue
        }
        const key = JSON.stringify(values)
        if (seen.has(key)) {
          throw new Error(`Duplicate key in "${table}".`)
        }
        seen.add(key)
      }
    }
    for (const { table, column, to, key } of references) {
      if (!changed.has(table) && !changed.has(to)) {
        continue
      }
      const parents = state.get(to)!
      const ids = key === "id" ? parents : new Set(Array.from(parents.values(), (row) => row[key]))
      for (const row of state.get(table)!.values()) {
        if (row[column] !== undefined && row[column] !== null && !ids.has(row[column])) {
          throw new Error(`Missing reference for "${table}.${column}".`)
        }
      }
    }
  }

  // Rows are immutable between writes. Copy only the tables a batch writes and publish them together after validation.
  type Change =
    | ColumnWrite
    | { type: "consumeOne"; table: string; where: Parameters<AdapterDriver["consumeOne"]>[0]["where"] }
  function apply(writes: Change[], guard = false): WriteResult[] {
    const state: Tables = new Map(tables)
    const changed = new Set<string>()
    const writable = (name: string) => {
      if (state.get(name) === tables.get(name)) {
        state.set(name, new Map(tables.get(name)!))
      }
      return state.get(name)!
    }
    function save(table: string, data: Row, previous?: Row) {
      const rows = writable(table)
      const next = structuredClone(data)
      for (const item of fields) {
        if (item.table !== table || (next[item.column] !== undefined && next[item.column] !== null)) {
          continue
        }
        if (item.field.required !== false && !item.field.onUpdate) {
          throw new Error(`Missing required field "${item.column}".`)
        }
        next[item.column] = null
      }
      if (next.id === undefined || next.id === null) {
        throw new Error("A row needs an id.")
      }
      if (previous && previous.id !== next.id) {
        rows.delete(previous.id)
      }
      if (rows.has(next.id) && rows.get(next.id) !== previous) {
        throw new Error(`Duplicate id in "${table}".`)
      }
      if (
        !previous ||
        previous.id !== next.id ||
        keys.some((key) => key.table === table && key.columns.some((column) => previous[column] !== next[column])) ||
        references.some(
          (ref) =>
            (ref.table === table && previous[ref.column] !== next[ref.column]) ||
            (ref.to === table && previous[ref.key] !== next[ref.key])
        )
      ) {
        changed.add(table)
      }
      rows.set(next.id, next)
      return next
    }
    function remove(table: string, row: Row) {
      changed.add(table)
      if (!writable(table).delete(row.id)) {
        return
      }
      for (const ref of references) {
        if (ref.to !== table) {
          continue
        }
        for (const child of state.get(ref.table)!.values()) {
          if (child[ref.column] === undefined || child[ref.column] === null || child[ref.column] !== row[ref.key]) {
            continue
          }
          if (!ref.onDelete || ref.onDelete === "cascade") {
            remove(ref.table, child)
          } else if (ref.onDelete === "set null" || ref.onDelete === "set default") {
            const value = ref.onDelete === "set null" ? null : ref.field.defaultValue
            save(ref.table, { ...child, [ref.column]: typeof value === "function" ? value() : value }, child)
          }
        }
      }
    }
    function execute(w: Change): WriteResult {
      const { table } = w
      if (w.type === "create") {
        return save(table, w.data)
      }
      if (w.type === "createMany") {
        for (const data of w.data) {
          save(table, data)
        }
        return w.data.length
      }
      const rows = rowsOf(state, table, w.where)
      if (w.type === "deleteMany") {
        for (const row of rows) {
          remove(table, row)
        }
        return rows.length
      }
      if (w.type === "updateMany") {
        for (const row of rows) {
          save(table, { ...row, ...w.update }, row)
        }
        return rows.length
      }
      const row = rows[0]
      if (!row) {
        return null
      }
      if (w.type === "consumeOne") {
        remove(table, row)
        return row
      }
      if (w.type === "update") {
        return save(table, { ...row, ...w.update }, row)
      }
      if (w.type === "incrementOne") {
        const next = { ...row, ...w.set }
        for (const [key, value] of Object.entries(w.increment)) {
          next[key] = Number(row[key] ?? 0) + value
        }
        return save(table, next, row)
      }
      throw new Error("Unknown write.")
    }
    const results: WriteResult[] = []
    for (const write of writes) {
      const result = execute(write)
      if (!results.length && guard && (result === null || result === 0)) {
        return []
      }
      validate(state, changed)
      changed.clear()
      results.push(result)
    }
    for (const [name, rows] of state) {
      tables.set(name, rows)
    }
    return structuredClone(results)
  }

  const driver: AdapterDriver = {
    async create(input) {
      return apply([{ type: "create", ...input }])[0] as Row
    },
    async createMany(input) {
      apply([{ type: "createMany", ...input }])
      return input.data.map((row) => project(tables.get(input.table)!.get(row.id)!))
    },
    async findOne({ table, where, select }) {
      const row = rowsOf(tables, table, where)[0]
      return row ? project(row, select) : null
    },
    async findMany({ table, where, select, matchAny, distinct, sortBy, after, limit, offset = 0 }) {
      const snapshot = tables.get(table)!
      if (
        !where.length &&
        !matchAny &&
        !distinct &&
        sortBy.length === 1 &&
        sortBy[0]!.column === "id" &&
        limit !== undefined &&
        limit >= 0 &&
        offset >= 0
      ) {
        return idPage(snapshot, sortBy, after, offset, limit).map((row) => project(row, select))
      }
      let rows =
        byReference(snapshot, where, (column) =>
          references.some((ref) => ref.table === table && ref.column === column && ref.key === "id")
        ) ?? rowsOf(tables, table, where)
      if (matchAny) {
        const tests = matchAny.map((list) => matches(tables, list))
        rows = rows.filter((row) => tests.some((test) => test(row)))
      }
      if (sortBy.length) {
        rows.sort((a, b) => order(sortBy, a, b))
      }
      if (distinct) {
        const seen = new Set<unknown>()
        rows = rows.filter((row) => {
          const value = row[distinct]
          if (value === undefined || value === null) {
            return true
          }
          const key = value instanceof Date ? value.getTime() : value
          if (seen.has(key)) {
            return false
          }
          seen.add(key)
          return true
        })
      }
      if (after) {
        const cursor = Object.fromEntries(sortBy.map(({ column }, i) => [column, after[i]]))
        rows = rows.filter((row) => order(sortBy, row, cursor) > 0)
      }
      return rows.slice(offset, limit === undefined ? undefined : offset + limit).map((row) => project(row, select))
    },
    async count({ table, where }) {
      return rowsOf(tables, table, where).length
    },
    async countGroups({ table, where, groupBy, min }) {
      const groups = new Map<string, { group: Row; count: number; min?: Row }>()
      for (const row of rowsOf(tables, table, where)) {
        const group = project(row, groupBy)
        const key = JSON.stringify(group)
        const entry = groups.get(key) ?? { group, count: 0, ...(min ? { min: project(row, min) } : {}) }
        entry.count++
        for (const field of min ?? []) {
          const v = row[field],
            previous = entry.min![field]
          if (v !== undefined && v !== null && (previous === undefined || previous === null || v < previous)) {
            entry.min![field] = structuredClone(v)
          }
        }
        groups.set(key, entry)
      }
      return Array.from(groups.values())
    },
    async update(input) {
      return apply([{ type: "update", ...input }])[0] as Row | null
    },
    async updateMany(input) {
      return apply([{ type: "updateMany", ...input }])[0] as number
    },
    async consumeOne(input) {
      return apply([{ type: "consumeOne", ...input }])[0] as Row | null
    },
    async deleteMany(input) {
      return apply([{ type: "deleteMany", ...input }])[0] as number
    },
    async incrementOne(input) {
      return apply([{ type: "incrementOne", ...input }])[0] as Row | null
    },
    async batch(writes) {
      return apply(writes)
    },
    async batchWith({ queries, writes }) {
      if (queries.length || !writes.length) {
        throw new TypeError("Memory batches accept only adapter writes and need at least one.")
      }
      return apply(writes, true).length > 0
    },
    withTransaction() {
      throw new TypeError("Memory databases cannot join an external transaction.")
    }
  }
  return driver
}
