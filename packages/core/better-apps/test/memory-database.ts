// A small in-memory database adapter for the core's own tests, which can't depend on @better-apps/database-drizzle because it
// depends on the core. Features and apps test against SQLite through @better-apps/testing instead.
import type {
  DatabaseAdapter,
  DatabaseAdapterFactory,
  DatabaseLimits,
  Row,
  SortBy,
  Where,
  WriteOperation
} from "../src/index.js"

function compare(left: unknown, right: unknown): number {
  const a = left instanceof Date ? left.getTime() : left
  const b = right instanceof Date ? right.getTime() : right
  if (a === b) {
    return 0
  }
  return (a as number) < (b as number) ? -1 : 1
}

function matches(row: Row, where: readonly Where[] = []): boolean {
  return where.every((condition) => {
    if (condition.path !== undefined || condition.matches || condition.anyOf) {
      throw new Error("The memory database only compares whole fields.")
    }
    const { field, value, operator = "eq" } = condition
    const actual = row[field] ?? null
    switch (operator) {
      case "eq":
        return compare(actual, value) === 0
      case "ne":
        return compare(actual, value) !== 0
      case "lt":
        return compare(actual, value) < 0
      case "lte":
        return compare(actual, value) <= 0
      case "gt":
        return compare(actual, value) > 0
      case "gte":
        return compare(actual, value) >= 0
      case "in":
        return (value as unknown[]).some((item) => compare(actual, item) === 0)
      default:
        throw new Error(`The memory database doesn't support "${operator}".`)
    }
  })
}

/** A write of the app's own, as an ORM's query stands for one: it returns how many rows it changed. */
export function memoryWrite(run: (rows: (model: string) => Row[]) => number) {
  // Awaiting an ORM's query runs it, and this one is only for the adapter to run.
  const notAwaited = Promise.resolve()
  return Object.assign(notAwaited, { run })
}

/** The memory database, with its tables and every batch it ran, for assertions. */
export interface MemoryDatabase {
  database: DatabaseAdapterFactory
  tables: Map<string, Row[]>
  batches: WriteOperation[][]
  /** The transactions of the app's own that events were saved in. */
  transactions: object[]
  /** Makes the next write fail, to test what a failure leaves behind. */
  failNextWrite(error?: Error): void
}

export function memoryDatabase(limits?: DatabaseLimits): MemoryDatabase {
  const tables = new Map<string, Row[]>()
  const batches: WriteOperation[][] = []
  const transactions: object[] = []
  let nextFailure: Error | undefined
  const rows = (model: string) => {
    const table = tables.get(model) ?? []
    tables.set(model, table)
    return table
  }
  const checkFailure = () => {
    const error = nextFailure
    nextFailure = undefined
    if (error) {
      throw error
    }
  }

  const adapter: DatabaseAdapter = {
    id: "memory",
    options: {},
    schema: {},
    limits,
    async create({ model, data }) {
      checkFailure()
      const row = { ...data, id: data.id ?? crypto.randomUUID() }
      if (rows(model).some((existing) => existing.id === row.id)) {
        throw new Error(`Duplicate id ${String(row.id)}`)
      }
      rows(model).push(row)
      return { ...row } as never
    },
    async createMany({ model, data }) {
      return Promise.all(data.map((item) => adapter.create({ model, data: item }))) as never
    },
    async findOne({ model, where }) {
      const row = rows(model).find((candidate) => matches(candidate, where))
      return (row ? { ...row } : null) as never
    },
    async findMany({ model, where, sortBy, after, limit, select }) {
      let keys: readonly SortBy[] = []
      if (sortBy) {
        keys = "field" in sortBy ? [sortBy] : sortBy
      }
      const byKeys = (a: Row, b: Row) => {
        for (const { field, direction } of keys) {
          const order = compare(a[field], b[field])
          if (order !== 0) {
            return direction === "asc" ? order : -order
          }
        }
        return 0
      }
      const sorted = rows(model)
        .filter((row) => matches(row, where) && (!after || byKeys(row, after) > 0))
        .sort(byKeys)
        .slice(0, limit)
      return sorted.map((row) =>
        select ? Object.fromEntries(select.map((field) => [field, row[field]])) : { ...row }
      ) as never
    },
    async count({ model, where }) {
      return rows(model).filter((row) => matches(row, where)).length
    },
    async countGroups() {
      throw new Error("The memory database doesn't count groups.")
    },
    async update({ model, where, update }) {
      checkFailure()
      const row = rows(model).find((candidate) => matches(candidate, where))
      if (!row) {
        return null
      }
      Object.assign(row, update)
      return { ...row } as never
    },
    async updateMany({ model, where, update }) {
      const matched = rows(model).filter((row) => matches(row, where))
      for (const row of matched) {
        Object.assign(row, update)
      }
      return matched.length
    },
    async incrementOne({ model, where, increment, set }) {
      checkFailure()
      const row = rows(model).find((candidate) => matches(candidate, where))
      if (!row) {
        return null
      }
      for (const [field, amount] of Object.entries(increment)) {
        row[field] = Number(row[field] ?? 0) + amount
      }
      Object.assign(row, set)
      return { ...row } as never
    },
    async consumeOne({ model, where }) {
      checkFailure()
      const list = rows(model),
        i = list.findIndex((row) => matches(row, where))
      return i < 0 ? null : (list.splice(i, 1)[0] as never)
    },
    async deleteMany({ model, where }) {
      const kept = rows(model).filter((row) => !matches(row, where))
      const removed = rows(model).length - kept.length
      tables.set(model, kept)
      return removed
    },
    async batch(operations) {
      batches.push([...operations])
      const snapshot = new Map([...tables].map(([model, table]) => [model, table.map((row) => ({ ...row }))]))
      try {
        const results = []
        for (const operation of operations) {
          switch (operation.type) {
            case "create":
              results.push(await adapter.create(operation))
              break
            case "createMany":
              results.push((await adapter.createMany(operation)).length)
              break
            case "update":
              results.push(await adapter.update(operation))
              break
            case "updateMany":
              results.push(await adapter.updateMany(operation))
              break
            case "incrementOne":
              results.push(await adapter.incrementOne(operation))
              break
            case "deleteMany":
              results.push(await adapter.deleteMany(operation))
              break
          }
        }
        return results
      } catch (error) {
        tables.clear()
        for (const [model, table] of snapshot) {
          tables.set(model, table)
        }
        throw error
      }
    },
    async batchWith({ queries, operations }) {
      const snapshot = new Map([...tables].map(([model, table]) => [model, table.map((row) => ({ ...row }))]))
      const undo = () => {
        tables.clear()
        for (const [model, table] of snapshot) {
          tables.set(model, table)
        }
      }
      try {
        for (const [index, query] of queries.entries()) {
          const changed = (query as ReturnType<typeof memoryWrite>).run(rows)
          if (index === 0 && changed === 0) {
            undo()
            return false
          }
        }
        const [first] = await adapter.batch(operations)
        if (queries.length === 0 && (first === null || first === 0)) {
          undo()
          return false
        }
        return true
      } catch (error) {
        undo()
        throw error
      }
    },
    withTransaction(tx) {
      transactions.push(tx)
      return adapter
    }
  }

  return {
    database: ({ schema }) => {
      adapter.schema = schema
      return adapter
    },
    tables,
    batches,
    transactions,
    failNextWrite(error = new Error("The write failed.")) {
      nextFailure = error
    }
  }
}
