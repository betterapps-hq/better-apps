import type {
  CountGroup,
  DatabaseAdapter,
  DatabaseAdapterFactory,
  DatabaseLimits,
  DatabaseSchema,
  FieldAttribute,
  FieldValue,
  JoinOption,
  JsonScalar,
  JsonWhere,
  RelatedWhere,
  Row,
  SortBy,
  TableSchema,
  Where,
  WhereOperator,
  WriteOperation,
  WriteResult
} from "./index.js"
// Forked from Better Auth's db/adapter/factory.ts and the naming helpers beside it (get-default-model-name.ts,
// get-default-field-name.ts, get-model-name.ts and get-field-name.ts). It maps logical model and field names to tables
// and columns and converts values on their way in and out, so an ORM adapter only builds queries.
import { planJoins, attachJoins, type ColumnJoin } from "./joins.js"

/** A condition with its field mapped to a column, and its value to what the driver stores. */
export type ColumnWhere = { connector: "AND" | "OR" } & (
  | {
      type: "field"
      column: string
      value: unknown
      operator: WhereOperator
      mode: "sensitive" | "insensitive"
      /** Whether the column references a row, so its values say what a row belongs to. */
      isReference?: boolean
      /** Whole JSON values need JSON binding even when the value itself is an array. */
      isJson?: boolean
      /** Whether an index starts with the column, so its values find rows without reading the others. */
      isIndexed?: boolean
    }
  /** On a value inside a JSON column. Any of the `values` matches. */
  | { type: "json"; column: string; path: string; values: readonly JsonScalar[] }
  /**
   * On a row of another table, whose `relatedColumn` has the same value as `column`. With `isPointedTo`, that's a row
   * that references this one, and otherwise the one that this row references. `isMany` says whether very many can match,
   * when that's known. `isIndexed` says whether an index starts with the `relatedColumn`.
   */
  | {
      type: "related"
      column: string
      table: string
      relatedColumn: string
      isPointedTo: boolean
      isMany: boolean | undefined
      isIndexed: boolean
      where: ColumnWhere[]
    }
  /** Lists of conditions, of which at least one has to match. */
  | { type: "anyOf"; lists: ColumnWhere[][] }
)

/** A sort key mapped to its column. */
export interface ColumnSort {
  column: string
  direction: "asc" | "desc"
}

/** A batch write with names mapped to the ORM schema's table and column keys. */
export type ColumnWrite =
  | { type: "create"; table: string; data: Row }
  | { type: "createMany"; table: string; data: Row[] }
  | {
      type: "update" | "updateMany"
      table: string
      where: ColumnWhere[]
      update: Row
      /** Whether it sets the id or part of a unique key, so it has to come after the writes before it. */
      setsKey?: boolean
    }
  | { type: "incrementOne"; table: string; where: ColumnWhere[]; increment: Record<string, number>; set: Row }
  | { type: "deleteMany"; table: string; where: ColumnWhere[] }

/** The queries an ORM adapter runs. Tables and columns are the ORM schema's keys, and values are already converted. */
export interface AdapterDriver {
  create(input: { table: string; data: Row }): Promise<Row>
  createMany(input: { table: string; data: Row[] }): Promise<Row[]>
  findOne(input: {
    joins?: ColumnJoin[]
    table: string
    where: ColumnWhere[]
    select?: string[] | undefined
  }): Promise<Row | null>
  findMany(input: {
    joins?: ColumnJoin[]
    table: string
    where: ColumnWhere[]
    /** Lists of conditions, each looked up by itself. A row has to match one of them. */
    matchAny?: ColumnWhere[][] | undefined
    /** Keeps only the first row for each value of this column. */
    distinct?: string | undefined
    sortBy: ColumnSort[]
    /** The driver values of the sort keys from the previous page's last row. */
    after?: unknown[] | undefined
    limit?: number | undefined
    offset?: number | undefined
    select?: string[] | undefined
  }): Promise<Row[]>
  count(input: { table: string; where: ColumnWhere[] }): Promise<number>
  countGroups(input: { table: string; where: ColumnWhere[]; groupBy: string[]; min?: string[] }): Promise<CountGroup[]>
  update(input: { table: string; where: ColumnWhere[]; update: Row }): Promise<Row | null>
  updateMany(input: { table: string; where: ColumnWhere[]; update: Row }): Promise<number>
  incrementOne(input: {
    table: string
    where: ColumnWhere[]
    increment: Record<string, number>
    set: Row
  }): Promise<Row | null>
  consumeOne(input: { table: string; where: ColumnWhere[] }): Promise<Row | null>
  deleteMany(input: { table: string; where: ColumnWhere[] }): Promise<number>
  batch(writes: ColumnWrite[]): Promise<WriteResult[]>
  /** Runs the app's own queries, then writes, or nothing at all when the first of them all changes no row. */
  batchWith(input: { queries: readonly unknown[]; writes: ColumnWrite[] }): Promise<boolean>
  /** The driver inside a transaction of the app's own. */
  withTransaction(tx: object): AdapterDriver
}

/** Where a value is going to or coming from. */
export interface ValueContext {
  table: string
  column: string
  field: FieldAttribute
}

export interface AdapterFactoryConfig {
  verifySchema?(schema: DatabaseSchema): Promise<string[]>
  /** The adapter's name, such as `drizzle`. */
  id: string
  /** The adapter's configuration, which schema generators read. */
  options: Record<string, unknown>
  /** What the database takes, asked for each request. */
  getLimits: () => DatabaseLimits
  /** Whether the database stores JSON natively. Otherwise JSON is stored as text. */
  supportsJSON: boolean
  /** Whether the database stores arrays natively. Otherwise arrays are stored as JSON text. */
  supportsArrays: boolean
  /** Generates the id of a created row that has none, or `false` to leave it to the database. */
  generateId: ((table: string) => string) | false
  /** Converts a value bound for a column, after the built-in conversions. */
  toDriver?: ((value: unknown, context: ValueContext) => unknown) | undefined
  /** Converts a value read from a column, before the built-in conversions. */
  fromDriver?: ((value: unknown, context: ValueContext) => unknown) | undefined
}

const idAttribute: FieldAttribute = { type: "string", required: true }

function parseJson(value: string): unknown {
  try {
    return JSON.parse(value)
  } catch {
    return value
  }
}

// Values in a where clause or cursor may arrive as strings, such as from a query string.
function coerce(field: FieldAttribute, value: unknown): unknown {
  if (field.type === "number" && typeof value === "string" && value.trim() !== "") {
    const number = Number(value)
    return Number.isNaN(number) ? value : number
  }
  if (field.type === "boolean" && typeof value === "string") {
    return value === "true"
  }
  return value
}

function sortKeys(sortBy: SortBy | readonly SortBy[] | undefined): readonly SortBy[] {
  if (sortBy === undefined) {
    return []
  }
  return "field" in sortBy ? [sortBy] : sortBy
}

/** Creates a database adapter factory from the queries an ORM adapter runs. */
export function createAdapterFactory(config: AdapterFactoryConfig, driver: AdapterDriver): DatabaseAdapterFactory {
  return ({ schema }: { schema: DatabaseSchema }): DatabaseAdapter => {
    function getTable(model: string): TableSchema {
      const table = Object.hasOwn(schema, model) && schema[model]
      if (table) {
        return table
      }
      const meant = Object.keys(schema).filter((key) => key.endsWith(`.${model}`))
      throw new Error(
        meant.length > 0
          ? `There's no "${model}" table. Use its full name: ${meant.map((key) => `"${key}"`).join(" or ")}.`
          : `There's no "${model}" table. Check the model name in your schema.`
      )
    }
    const getTableName = (model: string) => getTable(model).modelName

    // Kept for each model, since every row that's read goes through its fields.
    const fieldsOf = new Map<string, [string, FieldAttribute][]>()
    function getFields(model: string): [string, FieldAttribute][] {
      const known = fieldsOf.get(model)
      if (known) {
        return known
      }
      const fields: [string, FieldAttribute][] = [["id", idAttribute], ...Object.entries(getTable(model).fields)]
      fieldsOf.set(model, fields)
      return fields
    }

    // Resolves a field name or a custom fieldName to the logical field. Every model has an implicit `id`.
    function getField(model: string, field: string): [string, FieldAttribute] {
      if (field === "id") {
        return ["id", idAttribute]
      }
      const fields = getTable(model).fields
      const attribute = Object.hasOwn(fields, field) && fields[field]
      if (attribute) {
        return [field, attribute]
      }
      const match = Object.entries(fields).find(([, candidate]) => candidate.fieldName === field)
      if (!match) {
        throw new Error(`The "${model}" model has no "${field}" field.`)
      }
      return match
    }

    const getColumn = (name: string, field: FieldAttribute) => field.fieldName ?? name

    /** Whether an index of the table starts with a field. */
    const isIndexed = (model: string, name: string, { index, unique }: FieldAttribute) =>
      name === "id" ||
      index === true ||
      unique === true ||
      getTable(model).indexes?.some(({ fields }) => fields[0] === name) === true

    function toStorage(table: string, column: string, field: FieldAttribute, value: unknown): unknown {
      let result = value
      if (field.type === "json" && !config.supportsJSON && result !== null && result !== undefined) {
        result = JSON.stringify(result)
      } else if (
        (field.type === "string[]" || field.type === "number[]") &&
        !config.supportsArrays &&
        Array.isArray(result)
      ) {
        result = JSON.stringify(result)
      }
      return config.toDriver ? config.toDriver(result, { table, column, field }) : result
    }

    async function toRow(
      model: string,
      data: Row,
      action: "create" | "update",
      incrementFields?: ReadonlyMap<string, string>
    ): Promise<Row> {
      const fields = getTable(model).fields
      for (const key of Object.keys(data)) {
        if (key !== "id" && !Object.hasOwn(fields, key)) {
          throw new Error(`The "${model}" model has no "${key}" field.`)
        }
      }
      const table = getTableName(model)
      const row: Row = {}
      let hasAssignment = !!incrementFields?.size
      for (const [name, field] of getFields(model)) {
        const input = data[name]
        const column = getColumn(name, field)
        const incrementField = incrementFields?.get(column)
        if (incrementField !== undefined) {
          // Only an explicit assignment conflicts. The increment replaces any automatic onUpdate value.
          if (input !== undefined) {
            throw new Error(`You cannot both increment and set "${incrementField}" in one call.`)
          }
          continue
        }
        // As in Better Auth, transforms can supply missing create values. Partial updates only fill onUpdate fields.
        if (action === "update" && input === undefined && !field.onUpdate) {
          continue
        }
        let value = input
        if (action === "create" && name === "id" && value === undefined && config.generateId) {
          value = config.generateId(table)
        }
        // As upstream, a default replaces a missing value, or a null one for a field explicitly marked required.
        if (
          action === "create" &&
          (value === undefined || (value === null && field.required === true)) &&
          field.defaultValue !== undefined
        ) {
          value = typeof field.defaultValue === "function" ? field.defaultValue() : field.defaultValue
        }
        if (action === "update" && value === undefined && field.onUpdate) {
          value = field.onUpdate()
        }
        // Dates sent as JSON arrive as strings.
        if (field.type === "date" && typeof value === "string") {
          value = new Date(value)
        }
        if (field.transform?.input) {
          value = await field.transform.input(value as FieldValue)
        }
        // If the transform leaves the field empty, prevent Drizzle's $onUpdate from filling it on insert.
        if (
          action === "create" &&
          value === undefined &&
          field.onUpdate &&
          field.defaultValue === undefined &&
          field.required !== true
        ) {
          value = null
        }
        if (value === undefined) {
          continue
        }
        const stored = toStorage(table, column, field, value)
        if (stored !== undefined) {
          row[column] = stored
          // An automatic timestamp alone must not make a guarded transition succeed.
          hasAssignment ||= input !== undefined
        }
      }
      if (action === "update" && !hasAssignment) {
        throw new Error("An update needs at least one field to set or increment.")
      }
      return row
    }

    async function fromRow(model: string, row: Row, select?: readonly string[]): Promise<Row> {
      const table = getTableName(model)
      const result: Row = {}
      for (const [name, field] of getFields(model)) {
        const column = getColumn(name, field)
        if ((select?.length && !select.includes(name)) || !(column in row)) {
          continue
        }
        let value = row[column]
        if (value !== null && value !== undefined) {
          if (config.fromDriver) {
            value = config.fromDriver(value, { table, column, field })
          }
          if (name === "id" || field.references?.field === "id") {
            value = String(value)
          } else if (
            typeof value === "string" &&
            ((field.type === "json" && !config.supportsJSON) ||
              ((field.type === "string[]" || field.type === "number[]") && !config.supportsArrays))
          ) {
            value = parseJson(value)
          }
        }
        if (field.transform?.output) {
          value = await field.transform.output(value as FieldValue)
        }
        result[name] = value
      }
      return result
    }

    function toJsonWhere(model: string, { field: fieldName, path, ...condition }: JsonWhere): ColumnWhere {
      const { value, operator = "eq", connector = "AND" } = condition
      const [name, field] = getField(model, fieldName)
      if (field.type !== "json") {
        throw new Error(`Only json fields have values to find by a path, and "${fieldName}" isn't one.`)
      }
      if (/["\\]/.test(path)) {
        throw new Error(
          `The path "${path}" on "${fieldName}" has a quote or a backslash, which a key can't be found by.`
        )
      }
      const values = Array.isArray(value) ? (value as readonly JsonScalar[]) : [value as JsonScalar]
      if ((operator === "in") !== Array.isArray(value)) {
        throw new Error(
          operator === "in"
            ? `The "in" operator on "${fieldName}" needs a list of values.`
            : `A list of values for "${path}" in "${fieldName}" needs the "in" operator.`
        )
      }
      if (values.some((item) => !["string", "number", "boolean"].includes(typeof item))) {
        throw new Error(`"${path}" in "${fieldName}" can only be compared with text, numbers and booleans.`)
      }
      return { type: "json", column: getColumn(name, field), connector, path, values }
    }

    function toRelatedWhere(
      model: string,
      { field: fieldName, from, isMany, ...condition }: RelatedWhere
    ): ColumnWhere {
      const { matches, connector = "AND" } = condition
      const owner = from ?? model
      const [name, field] = getField(owner, fieldName)
      const { references } = field
      if (!references || (from !== undefined && references.model !== model)) {
        const to = from === undefined ? "another row" : `the "${model}" model`
        throw new Error(`The "${fieldName}" field of the "${owner}" model doesn't reference ${to}.`)
      }
      const pointing = getColumn(name, field)
      const pointedTo = getColumn(...getField(references.model, references.field))
      const other = from ?? references.model
      return {
        type: "related",
        connector,
        table: getTableName(other),
        column: from === undefined ? pointing : pointedTo,
        relatedColumn: from === undefined ? pointedTo : pointing,
        isPointedTo: from !== undefined,
        isMany,
        isIndexed: from === undefined || isIndexed(owner, name, field),
        where: toWhere(other, matches)
      }
    }

    function toWhere(model: string, where: readonly Where[] = []): ColumnWhere[] {
      const table = getTableName(model)
      return where.map((item): ColumnWhere => {
        if (item.anyOf) {
          const { anyOf, connector = "AND" } = item
          return { type: "anyOf", connector, lists: anyOf.map((list) => toWhere(model, list)) }
        }
        if (item.path !== undefined) {
          return toJsonWhere(model, item)
        }
        if (item.matches) {
          return toRelatedWhere(model, item)
        }
        const { field: fieldName, value, operator = "eq", connector = "AND", mode = "sensitive" } = item
        const [name, field] = getField(model, fieldName)
        const column = getColumn(name, field)
        const about = {
          isReference: field.references !== undefined,
          isIndexed: isIndexed(model, name, field),
          isJson: field.type === "json"
        }
        const convert = (one: unknown) => toStorage(table, column, field, coerce(field, one))
        if (operator === "in" || operator === "not_in") {
          if (!Array.isArray(value)) {
            throw new Error(`The "${operator}" operator on "${fieldName}" needs a list of values.`)
          }
          const values = (value as readonly unknown[]).map(convert)
          return { type: "field", column, operator, connector, mode, value: values, ...about }
        }
        return { type: "field", column, operator, connector, mode, value: convert(value), ...about }
      })
    }

    function toSort(model: string, sortBy: SortBy | readonly SortBy[] | undefined, after: Row | undefined) {
      const table = getTableName(model)
      const keys = sortKeys(sortBy).map(({ field: fieldName, direction }) => {
        const [name, field] = getField(model, fieldName)
        return { name, field, column: getColumn(name, field), direction }
      })
      const columns: ColumnSort[] = keys.map(({ column, direction }) => ({ column, direction }))
      if (!after) {
        return { sortBy: columns, after: undefined }
      }
      if (!keys.length) {
        throw new Error("A cursor needs a sort order. Pass sortBy with after.")
      }
      const values = keys.map(({ name, field, column }) => {
        const value = after[name]
        if (value === undefined || value === null) {
          throw new Error(`The cursor needs a value for "${name}", one of the sort keys.`)
        }
        return toStorage(table, column, field, coerce(field, value))
      })
      return { sortBy: columns, after: values }
    }

    function projection(model: string, fields: readonly string[]) {
      const names: string[] = []
      const columns: string[] = []
      for (const key of fields) {
        const [name, field] = getField(model, key)
        if (!names.includes(name)) {
          names.push(name)
          columns.push(getColumn(name, field))
        }
      }
      return { names, columns }
    }

    function requireWhere(type: string, where: readonly Where[]) {
      if (!where.length) {
        throw new Error(`${type} changes a single row, so it needs at least one condition.`)
      }
    }

    async function toIncrement(model: string, increment: Record<string, number>, set: Row | undefined) {
      const columns: Record<string, number> = {}
      const callerFieldByColumn = new Map<string, string>()
      for (const [fieldName, delta] of Object.entries(increment)) {
        const [name, field] = getField(model, fieldName)
        if (field.type !== "number") {
          throw new Error(`Only number fields can be incremented, and "${fieldName}" is a ${String(field.type)} field.`)
        }
        if (!Number.isFinite(delta)) {
          throw new Error(`The increment for "${fieldName}" must be a finite number.`)
        }
        const column = getColumn(name, field)
        columns[column] = delta
        callerFieldByColumn.set(column, fieldName)
      }
      const assignments = await toRow(model, set ?? {}, "update", callerFieldByColumn)
      return { increment: columns, set: assignments }
    }

    function isKey(model: string, fieldName: string): boolean {
      const [name, field] = getField(model, fieldName)
      const isIndexed = getTable(model).indexes?.some(({ unique, fields }) => unique && fields.includes(name))
      return name === "id" || field.unique === true || isIndexed === true
    }

    async function toWrite(operation: WriteOperation): Promise<ColumnWrite> {
      const { model } = operation
      const table = getTableName(model)
      switch (operation.type) {
        case "create":
          return { type: "create", table, data: await toRow(model, operation.data, "create") }
        case "createMany":
          return {
            type: "createMany",
            table,
            data: await Promise.all(operation.data.map((item) => toRow(model, item, "create")))
          }
        case "update":
        case "updateMany":
          if (operation.type === "update") {
            requireWhere("update", operation.where)
          }
          return {
            type: operation.type,
            table,
            where: toWhere(model, operation.where),
            update: await toRow(model, operation.update, "update"),
            // Also one that the schema fills in by itself.
            setsKey: getFields(model).some(
              ([name, field]) => (name in operation.update || field.onUpdate !== undefined) && isKey(model, name)
            )
          }
        case "incrementOne":
          requireWhere("incrementOne", operation.where)
          return {
            type: "incrementOne",
            table,
            where: toWhere(model, operation.where),
            ...(await toIncrement(model, operation.increment, operation.set))
          }
        case "deleteMany":
          return { type: "deleteMany", table, where: toWhere(model, operation.where) }
      }
    }

    function joinsFor(model: string, select: readonly string[] | undefined, join: JoinOption | undefined) {
      const joins = join ? planJoins(schema, model, join) : []
      const { names, columns } = select ? projection(model, select) : {}
      if (columns?.length) {
        for (const { from } of joins) {
          if (!columns.includes(from)) {
            columns.push(from)
          }
        }
      }
      return { joins, columns, names }
    }

    const readRow = async <T extends Row>(model: string, row: Row | null, select?: readonly string[]) =>
      row ? ((await fromRow(model, row, select)) as T) : null

    return {
      id: config.id,
      options: config.options,
      schema,
      ...(config.verifySchema ? { verifySchema: () => config.verifySchema!(schema) } : {}),
      get limits() {
        return config.getLimits()
      },
      async create<T extends Row = Row>({ model, data }: { model: string; data: Row }) {
        const row = await driver.create({ table: getTableName(model), data: await toRow(model, data, "create") })
        return (await fromRow(model, row)) as T
      },
      async createMany<T extends Row = Row>({ model, data }: { model: string; data: readonly Row[] }) {
        if (!data.length) {
          return []
        }
        const rows = await Promise.all(data.map((item) => toRow(model, item, "create")))
        const created = await driver.createMany({ table: getTableName(model), data: rows })
        return Promise.all(created.map(async (row) => (await fromRow(model, row)) as T))
      },
      async findOne<T extends Row = Row>({ model, where, select, join }: Parameters<DatabaseAdapter["findOne"]>[0]) {
        const { joins, columns, names } = joinsFor(model, select, join)
        const row = await driver.findOne({
          table: getTableName(model),
          where: toWhere(model, where),
          ...(joins.length ? { joins } : {}),
          select: columns
        })
        const result = await readRow<T>(model, row, names)
        if (row && result && joins.length) {
          await attachJoins(driver, joins, [row], [result], fromRow)
        }
        return result
      },
      async findMany<T extends Row = Row>({
        model,
        where,
        matchAny,
        distinct,
        sortBy,
        after,
        limit,
        offset,
        join,
        select
      }: Parameters<DatabaseAdapter["findMany"]>[0]) {
        if (matchAny?.length === 0) {
          return []
        }
        const { joins, columns, names } = joinsFor(model, select, join)
        const rows = await driver.findMany({
          table: getTableName(model),
          where: toWhere(model, where),
          matchAny: matchAny?.map((list) => toWhere(model, list)),
          ...(distinct === undefined ? {} : { distinct: getColumn(...getField(model, distinct)) }),
          ...toSort(model, sortBy, after),
          limit,
          offset,
          ...(joins.length ? { joins } : {}),
          select: columns
        })
        const results = await Promise.all(rows.map(async (row) => (await fromRow(model, row, names)) as T))
        if (joins.length) {
          await attachJoins(driver, joins, rows, results, fromRow)
        }
        return results
      },
      async count({ model, where }) {
        return driver.count({ table: getTableName(model), where: toWhere(model, where) })
      },
      async countGroups({ model, where, groupBy, min }) {
        const keys = projection(model, groupBy)
        const smallest = min?.length ? projection(model, min) : undefined
        const groups = await driver.countGroups({
          table: getTableName(model),
          where: toWhere(model, where),
          groupBy: keys.columns,
          ...(smallest ? { min: smallest.columns } : {})
        })
        return Promise.all(
          groups.map(async ({ group, count, min: least }) => ({
            group: await fromRow(model, group, keys.names),
            count,
            ...(least ? { min: await fromRow(model, least, smallest?.names) } : {})
          }))
        )
      },
      async update<T extends Row = Row>({ model, where, update }: Parameters<DatabaseAdapter["update"]>[0]) {
        requireWhere("update", where)
        const row = await driver.update({
          table: getTableName(model),
          where: toWhere(model, where),
          update: await toRow(model, update, "update")
        })
        return readRow<T>(model, row)
      },
      async updateMany({ model, where, update }) {
        const count = await driver.updateMany({
          table: getTableName(model),
          where: toWhere(model, where),
          update: await toRow(model, update, "update")
        })
        if (!Number.isFinite(count)) {
          throw new Error(`Adapter "${config.id}" must return a finite row count from updateMany.`)
        }
        return count
      },
      async incrementOne<T extends Row = Row>({
        model,
        where,
        increment,
        set
      }: Parameters<DatabaseAdapter["incrementOne"]>[0]) {
        requireWhere("incrementOne", where)
        const row = await driver.incrementOne({
          table: getTableName(model),
          where: toWhere(model, where),
          ...(await toIncrement(model, increment, set))
        })
        return readRow<T>(model, row)
      },
      async consumeOne<T extends Row = Row>({ model, where }: Parameters<DatabaseAdapter["consumeOne"]>[0]) {
        requireWhere("consumeOne", where)
        return readRow<T>(model, await driver.consumeOne({ table: getTableName(model), where: toWhere(model, where) }))
      },
      async deleteMany({ model, where }) {
        return driver.deleteMany({ table: getTableName(model), where: toWhere(model, where) })
      },
      async batch(operations) {
        if (!operations.length) {
          return []
        }
        const writes = await Promise.all(operations.map(toWrite))
        const results = await driver.batch(writes)
        return Promise.all(
          results.map((result, index) =>
            typeof result === "number" || result === null ? result : fromRow(operations[index]!.model, result)
          )
        )
      },
      async batchWith({ queries, operations }) {
        return driver.batchWith({ queries, writes: await Promise.all(operations.map(toWrite)) })
      },
      withTransaction: (tx) => createAdapterFactory(config, driver.withTransaction(tx))({ schema })
    }
  }
}
