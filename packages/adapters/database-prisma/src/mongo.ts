import {
  createAdapterFactory,
  joinedRows,
  toSnakeCase,
  expectedIndexes,
  missingIndexes,
  transactionBatch,
  type AdapterDriver,
  type DatabaseAdapterFactory,
  type Row,
  type ColumnWhere,
  type FieldAttribute
} from "@better-apps/core/db/adapter"
import { filtered, incrementPipeline, selection, key } from "./mongo-query.js"

export type MongoOptions = {
  provider: "mongodb"
  /** Generate a missing ID for the mapped collection. ObjectId fields require 24 hexadecimal characters. */
  generateId?: ((table: string) => string) | undefined
  /** Use ObjectId for all models or a list of logical model names. */
  objectId?: boolean | readonly string[]
}
type MongoField = {
  name: string
  nativeType?: [string, unknown] | null
  dbName?: string | null
  kind?: string
  isRequired?: boolean
  isList?: boolean
  isUpdatedAt?: boolean
  hasDefaultValue?: boolean
}
type Metadata = { models: Record<string, { fields: MongoField[] }> }

function rawId(value: unknown) {
  return value && typeof value === "object" && "$oid" in value ? value.$oid : value
}
function oid(value: unknown) {
  if (value === null) {
    return null
  }
  if (typeof value !== "string" || !/^[0-9a-f]{24}$/i.test(value)) {
    throw new TypeError("MongoDB ObjectId requires 24 hexadecimal characters.")
  }
  return { $oid: value.toLowerCase() }
}
// BSON ObjectId layout: https://www.mongodb.com/docs/manual/reference/bson-types/#objectid
let processId: string | undefined
let counter = 0
function newId() {
  if (processId === undefined) {
    const bytes = crypto.getRandomValues(new Uint8Array(8))
    processId = Array.from(bytes.subarray(0, 5), (b) => b.toString(16).padStart(2, "0")).join("")
    counter = new DataView(bytes.buffer).getUint32(4) % 0x1000000
  }
  const time = Math.floor(Date.now() / 1000)
    .toString(16)
    .padStart(8, "0")
  const id = time + processId + counter.toString(16).padStart(6, "0")
  counter = (counter + 1) % 0x1000000
  return id
}

export interface MongoDatabase {
  $runCommandRaw?(command: Row): Promise<unknown>
  $transaction<T>(run: (client: object) => Promise<T>): Promise<T>
}
interface Delegate {
  aggregateRaw(args: { pipeline: Row[] }): Promise<Row[]>
  create(args: Row): Promise<Row>
  createMany(args: Row): Promise<unknown>
  update(args: Row): Promise<Row>
  updateMany(args: Row): Promise<{ count: number }>
  delete(args: Row): Promise<Row>
  deleteMany(args: Row): Promise<{ count: number }>
}
type Context = { client: object }
const id: FieldAttribute = { type: "string" }

type MongoIndex = { key: Row; unique?: boolean; partialFilterExpression?: Row; sparse?: boolean }

async function readIndexes(database: MongoDatabase, name: string): Promise<MongoIndex[]> {
  try {
    const result = (await database.$runCommandRaw!({ listIndexes: name })) as { cursor: { firstBatch: MongoIndex[] } }
    return result.cursor.firstBatch
  } catch (error) {
    if (!(error instanceof Error && error.message === "Unknown tagged value")) {
      throw error
    }
    // Prisma 6 interprets a document with a $type key as a tagged result. Return the
    // operators as key/value pairs instead, preserving extra predicates for validation.
    const result = (await database.$runCommandRaw!({
      aggregate: name,
      cursor: {},
      pipeline: [
        { $indexStats: {} },
        {
          $project: {
            key: 1,
            unique: "$spec.unique",
            sparse: "$spec.sparse",
            terms: {
              $map: {
                input: { $objectToArray: "$spec.partialFilterExpression" },
                in: {
                  k: "$$this.k",
                  rules: { $cond: [{ $eq: [{ $type: "$$this.v" }, "object"] }, { $objectToArray: "$$this.v" }, []] }
                }
              }
            }
          }
        }
      ]
    })) as { cursor: { firstBatch: (MongoIndex & { terms?: { k: string; rules: { k: string; v: unknown }[] }[] })[] } }
    return result.cursor.firstBatch.map(({ terms, ...index }) => {
      if (terms) {
        index.partialFilterExpression = Object.fromEntries(
          terms.map(({ k, rules }) => [k, Object.fromEntries(rules.map(({ k, v }) => [k, v]))])
        )
      }
      return index
    })
  }
}

// Match only the nullable-key predicates emitted by the Prisma schema generator.
function partialUniqueKey(filter: Row, columns: string[], types: Map<string, string>) {
  const nullable = columns.filter((column) => types.has(column))
  return (
    nullable.length > 0 &&
    Object.keys(filter).length === nullable.length &&
    nullable.every((column) => {
      const predicate = filter[column]
      return (
        !!predicate &&
        typeof predicate === "object" &&
        Object.keys(predicate).length === 1 &&
        "$type" in predicate &&
        predicate.$type === types.get(column)
      )
    })
  )
}

function indexType(field: FieldAttribute, objectId: boolean) {
  if (objectId) {
    return "objectId"
  }
  switch (field.type) {
    case "number":
      return field.bigint ? "long" : "number"
    case "boolean":
      return "bool"
    case "date":
      return "date"
    default:
      return "string"
  }
}

export function mongoAdapter(database: MongoDatabase, options: MongoOptions): DatabaseAdapterFactory {
  return ({ schema }) => {
    const metadata = "_runtimeDataModel" in database ? (database._runtimeDataModel as Metadata) : undefined
    const modelFields = (table: string) => metadata?.models[table[0]!.toUpperCase() + table.slice(1)]?.fields
    const usesOid = (field?: MongoField) => field?.nativeType?.[0] === "ObjectId"
    const objectIds = new Set(
      Object.entries(schema)
        .filter(([key, table]) => {
          if (options.objectId === undefined) {
            return usesOid(modelFields(table.modelName)?.find((f) => f.name === "id"))
          }
          return options.objectId === true || (Array.isArray(options.objectId) && options.objectId.includes(key))
        })
        .map(([, table]) => table.modelName)
    )
    function isObjectId(table: string, column: string, field: FieldAttribute) {
      if (column === "id") {
        return objectIds.has(table)
      }
      const ref = field.references
      return ref?.field === "id" && objectIds.has(schema[ref.model]!.modelName)
    }
    async function verifySchema() {
      const issues: string[] = []
      if (!database.$runCommandRaw) {
        throw new Error("MongoDB verification requires Prisma Client with $runCommandRaw.")
      }
      for (const table of Object.values(schema)) {
        if (table.disableMigrations) {
          continue
        }
        const name = toSnakeCase(table.modelName)
        const result = (await database.$runCommandRaw({ listCollections: 1, filter: { name }, nameOnly: true })) as {
          cursor: { firstBatch: unknown[] }
        }
        if (!result.cursor.firstBatch.length) {
          issues.push("Missing collection " + name + ".")
          continue
        }
        const indexes = await readIndexes(database, name)
        const keyOf = (name: string) => key(table.fields[name]?.fieldName ?? name)
        const nullable = new Map<string, string>()
        for (const [k, field] of Object.entries(table.fields)) {
          const optional =
            field.required === false ||
            (field.required === undefined && !!field.onUpdate && field.defaultValue === undefined)
          if (optional && field.type !== "json") {
            nullable.set(keyOf(k), indexType(field, isObjectId(table.modelName, k, field)))
          }
        }
        const actual = indexes.flatMap((index) => {
          const columns = Object.keys(index.key)
          const filter = index.partialFilterExpression
          if (index.sparse || (filter && (!index.unique || !partialUniqueKey(filter, columns, nullable)))) {
            return []
          }
          return [{ columns, unique: !!index.unique, filter: filter && JSON.stringify(filter) }]
        })
        issues.push(...missingIndexes(name, expectedIndexes(table, keyOf), actual))
        const fields = modelFields(table.modelName)
        if (!fields) {
          issues.push("Missing Prisma model " + table.modelName + ".")
          continue
        }
        // Prisma supplies defaults and manages relations. Only extra required values block a create.
        for (const field of fields) {
          if (
            field.name !== "id" &&
            !Object.hasOwn(table.fields, field.name) &&
            field.isRequired &&
            !field.hasDefaultValue &&
            !field.isUpdatedAt &&
            !field.isList &&
            field.kind !== "object"
          ) {
            issues.push(`Unexpected required Prisma field ${name}.${field.dbName ?? field.name}.`)
          }
        }
        for (const [k, attr] of Object.entries({ id, ...table.fields })) {
          const field = fields.find((f) => f.name === k)
          if (!field || (field.dbName ?? field.name) !== keyOf(k)) {
            issues.push("Missing mapped Prisma field " + name + "." + k + ".")
          } else if (usesOid(field) !== isObjectId(table.modelName, k, attr)) {
            issues.push("Incompatible ObjectId mapping for " + name + "." + k + ".")
          }
        }
      }
      return issues
    }
    const models = new Map(
      Object.values(schema).map(({ modelName, fields }) => {
        const columns = new Map(
          Object.entries({ id, ...fields }).map(([name, field]) => [field.fieldName ?? name, { name, field }])
        )
        function encode(data: Row) {
          return Object.fromEntries(
            Object.entries(data).map(([column, value]) => {
              const { name, field } = columns.get(column)!
              return [name, isObjectId(modelName, column, field) ? rawId(value) : value]
            })
          )
        }
        function decode(row: Row, raw: boolean, selected?: string[]) {
          return Object.fromEntries(
            (selected?.length ? selected : [...columns.keys()]).map((column) => {
              const { field, name } = columns.get(column)!
              let value: unknown = row[raw ? key(column) : name] ?? null
              if (isObjectId(modelName, column, field)) {
                value = rawId(value)
              }
              if (raw && value !== null && field.type === "date") {
                value = new Date((value as { $date: string }).$date)
              }
              if (raw && value !== null && field.bigint) {
                value = Number((value as { $numberLong: string }).$numberLong ?? value)
              }
              return [column, value]
            })
          )
        }
        return [
          modelName,
          {
            encode,
            decode,
            bigints: new Set([...columns].filter(([, { field }]) => field.bigint).map(([column]) => column)),
            delegate(client: object) {
              const name = modelName[0]!.toLowerCase() + modelName.slice(1)
              const delegate = (client as Record<string, Delegate>)[name]
              if (!delegate) {
                throw new Error("Missing Prisma model " + modelName)
              }
              return delegate
            }
          }
        ]
      })
    )
    function driver({ client }: Context): AdapterDriver {
      const delegate = (table: string) => models.get(table)!.delegate(client)
      async function transaction<T>(run: (tx: Context) => Promise<T>) {
        if (client !== database) {
          throw new Error("MongoDB does not support nested transactions.")
        }
        return database.$transaction((tx) => run({ client: tx }))
      }
      // Only retry internal guarded writes. An application callback may have external effects.
      async function atomic<T>(run: (tx: object) => Promise<T>): Promise<T> {
        if (client !== database) {
          return run(client)
        }
        for (let attempt = 0; ; attempt++) {
          try {
            return await database.$transaction(run)
          } catch (error) {
            if (attempt >= 4 || !(error instanceof Error && "code" in error && error.code === "P2034")) {
              throw error
            }
          }
        }
      }
      async function select(input: Parameters<AdapterDriver["findMany"]>[0]) {
        if (input.limit === 0) {
          return []
        }
        const rows = await delegate(input.table).aggregateRaw({ pipeline: selection(input) })
        return rows.map((row) => {
          const result = models.get(input.table)!.decode(row, true, input.select)
          if (!input.joins) {
            return result
          }
          const related = input.joins.map(({ table }, i) =>
            ((row["__relation_" + i] as Row[] | undefined) ?? []).map((r) => models.get(table)!.decode(r, true))
          )
          return Object.assign(result, { [joinedRows]: related })
        })
      }
      async function ids(model: Delegate, where: ColumnWhere[], one = false) {
        const pipeline = filtered(where)
        if (one) {
          pipeline.push({ $limit: 1 })
        }
        pipeline.push({ $project: { _id: 1 } })
        return (await model.aggregateRaw({ pipeline })).map((row) => rawId(row._id))
      }
      async function update(table: string, where: ColumnWhere[], fields: Row, increment: Record<string, number> = {}) {
        const model = models.get(table)!
        return atomic(async (tx) => {
          const target = model.delegate(tx)
          const counters = Object.keys(increment)
          const project = Object.fromEntries(counters.map((name) => [key(name), 1]))
          const [match] = await target.aggregateRaw({
            pipeline: [...filtered(where), { $limit: 1 }, { $project: { _id: 1, ...project } }]
          })
          if (!match) {
            return null
          }
          // Prisma leaves null counters untouched. Initialize them in the transaction that selected the row.
          const data = { ...fields }
          for (const name of counters) {
            const delta = increment[name]!
            const current = match[key(name)]
            data[name] = current === null || current === undefined ? delta : { increment: delta }
          }
          const row = await target.update({ where: { id: rawId(match._id) }, data: model.encode(data) })
          return model.decode(row, false)
        })
      }
      return {
        async create({ table, data }) {
          const model = models.get(table)!
          return model.decode(await delegate(table).create({ data: model.encode(data) }), false)
        },
        async createMany({ table, data }) {
          if (!data.length) {
            return []
          }
          const model = models.get(table)!
          return atomic(async (tx) => {
            await model.delegate(tx).createMany({ data: data.map(model.encode) })
            return data.map((row) => model.decode(model.encode(row), false))
          })
        },
        findMany: select,
        async findOne(input) {
          return (await select({ ...input, sortBy: [], limit: 1 }))[0] ?? null
        },
        async count({ table, where }) {
          const rows = await delegate(table).aggregateRaw({ pipeline: [...filtered(where), { $count: "n" }] })
          return Number(rows[0]?.n ?? 0)
        },
        async countGroups({ table, where, groupBy, min = [] }) {
          const group = Object.fromEntries(groupBy.map((c) => [key(c), "$" + key(c)]))
          const minima = Object.fromEntries(min.map((c, i) => ["m" + i, { $min: "$" + key(c) }]))
          const rows = await delegate(table).aggregateRaw({
            pipeline: [...filtered(where), { $group: { _id: group, n: { $sum: 1 }, ...minima } }]
          })
          const { decode } = models.get(table)!
          return rows.map((row) => ({
            group: decode(row._id as Row, true, groupBy),
            count: Number(row.n),
            ...(min.length
              ? { min: decode(Object.fromEntries(min.map((c, i) => [key(c), row["m" + i]])), true, min) }
              : {})
          }))
        },
        update: (input) => update(input.table, input.where, input.update),
        async incrementOne({ table, where, set, increment }) {
          const stages = filtered(where)
          // A related guard needs $lookup. Keep that read and write in one transaction, and respect caller transactions.
          if (client !== database || !database.$runCommandRaw || stages.length !== 1 || !stages[0]?.$match) {
            return update(table, where, set, increment)
          }
          const model = models.get(table)!
          const result = (await database.$runCommandRaw({
            findAndModify: toSnakeCase(table),
            query: stages[0].$match,
            update: incrementPipeline(set, increment, model.bigints),
            new: true
          })) as { value: Row | null }
          return result.value === null ? null : model.decode(result.value, true)
        },
        updateMany: ({ table, where, update }) =>
          atomic(async (tx) => {
            const model = models.get(table)!,
              target = model.delegate(tx)
            return (
              await target.updateMany({ where: { id: { in: await ids(target, where) } }, data: model.encode(update) })
            ).count
          }),
        consumeOne: ({ table, where }) =>
          atomic(async (tx) => {
            const model = models.get(table)!,
              target = model.delegate(tx)
            const [id] = await ids(target, where, true)
            if (id === undefined) {
              return null
            }
            return model.decode(await target.delete({ where: { id } }), false)
          }),
        deleteMany: ({ table, where }) =>
          atomic(async (tx) => {
            const target = models.get(table)!.delegate(tx)
            return (await target.deleteMany({ where: { id: { in: await ids(target, where) } } })).count
          }),
        ...transactionBatch(transaction, driver),
        withTransaction: (tx) => driver({ client: tx })
      }
    }
    return createAdapterFactory(
      {
        id: "prisma",
        options: { ...options, objectId: Object.keys(schema).filter((k) => objectIds.has(schema[k]!.modelName)) },
        verifySchema,
        getLimits: () => ({}),
        generateId: options.generateId ?? ((table) => (objectIds.has(table) ? newId() : crypto.randomUUID())),
        supportsArrays: false,
        supportsJSON: true,
        toDriver: (v, { table, column, field }) => {
          if (isObjectId(table, column, field)) {
            return oid(v)
          }
          return field.bigint && typeof v === "number" ? BigInt(v) : v
        },
        fromDriver: (v) => (typeof v === "bigint" ? Number(v) : v)
      },
      driver({ client: database })
    )({ schema })
  }
}
