// Forked from Better Auth's drizzle-adapter/src/drizzle-adapter.ts. It builds the Drizzle queries for the factory and
// adds cursors on several columns, grouped counts, atomic batches, createMany, and conditions on JSON values and other
// rows. See docs/fork.md for what changed.
import { toSnakeCase } from "@better-apps/core"
import type { DatabaseAdapterFactory, DatabaseLimits, Row, WriteResult } from "@better-apps/core"
import {
  createAdapterFactory,
  joinedRows,
  type ColumnJoin,
  type AdapterDriver,
  type ColumnSort,
  type ColumnWhere,
  type ColumnWrite
} from "@better-apps/core/db/adapter"
import { verifySqlSchema } from "@better-apps/core/db/sql"
import {
  aliasedTable,
  and,
  asc,
  Column,
  count,
  desc,
  entityKind,
  eq,
  exists,
  getTableColumns,
  getTableName,
  gt,
  gte,
  inArray,
  is,
  isNotNull,
  isNull,
  lt,
  lte,
  min as smallest,
  ne,
  notExists,
  notInArray,
  or,
  sql,
  Table,
  type SQL
} from "drizzle-orm"
import { getTableConfig, type MySqlTable } from "drizzle-orm/mysql-core"
import { fromDriverDate, toDriverDate } from "./date-columns.js"
import { fromDriverJson, toDriverJson } from "./json-columns.js"
import { postgresInserts } from "./postgres-inserts.js"
import {
  everyOf,
  escapedLike,
  escapeLikePattern,
  jsonValueIn,
  maxSqliteListed,
  maxSqliteParameters,
  sqliteTextMatch,
  unionOf,
  someOf,
  withinSqlite,
  written,
  type Dialect
} from "./query-builders.js"
import { withoutValuesInErrors } from "./query-errors.js"

/** A Drizzle database for PostgreSQL, MySQL or SQLite, including Cloudflare D1. */
export interface DrizzleDatabase {
  select: unknown
  insert: unknown
  update: unknown
  delete: unknown
}

/** Configures `drizzleAdapter`. */
export interface DrizzleAdapterConfig {
  /** The kind of database the Drizzle schema is for. */
  provider: "pg" | "mysql" | "sqlite"
  /** The Drizzle schema that holds the feature tables. Defaults to the database's schema. */
  schema?: Record<string, unknown> | undefined
  /** Keeps camelCase table and column names in generated schemas instead of snake_case. Only the CLI reads it. */
  camelCase?: boolean | undefined
  /** The PostgreSQL schema generated tables go in. Only the CLI reads it. */
  schemaName?: string | undefined
  /**
   * Generates the id of a created row that has none. The default is `crypto.randomUUID()`. `false` leaves ids to the
   * database or the Drizzle schema, which MySQL doesn't support because it can't return the created row.
   */
  generateId?: (() => string) | false | undefined
  /**
   * Whether atomic writes go through the database's `batch()`. The default uses it whenever the database has one.
   * Drizzle's sqlite-proxy driver has `batch()` even without a batch callback, and then fails, so pass `false` there to
   * use a transaction instead.
   */
  batch?: boolean | undefined
  /**
   * What the database takes, which delivery and the features go by. On Cloudflare D1 it's 1,000 queries per request
   * unless this says otherwise, such as `{ queriesPerRequest: 10_000 }` on a paid plan. Other databases have no limit.
   */
  limits?: DatabaseLimits | undefined
}

// Drizzle's builders differ by dialect, so queries go through this loose shape. Each method returns the next step, and
// awaiting the last one runs the query.
interface Query extends PromiseLike<unknown> {
  values(values: Row | Row[]): Query
  select(rows: SQL): Query
  returning(fields?: Record<string, Column | SQL>): Query
  from(table: Table | SQL): Query
  where(condition: SQL | undefined): Query
  orderBy(...order: SQL[]): Query
  groupBy(...columns: Column[]): Query
  limit(limit: number): Query
  offset(offset: number): Query
  set(values: Row): Query
  for(strength: "update"): Query
  /** On a SQLite driver that answers at once, `sync` runs the query and returns its result. */
  prepare(): { execute(): { sync(): unknown } }
}

interface Database {
  select(fields?: Record<string, unknown>): Query
  selectDistinct(fields: Record<string, unknown>): Query
  insert(table: Table): Query
  update(table: Table): Query
  delete(table: Table): Query
  transaction?<T>(run: (tx: Database) => T): T
  batch?(queries: Query[]): Promise<unknown[]>
  /** Runs a query on this database or transaction, whichever one it was built on. PostgreSQL and MySQL have it. */
  execute?(query: Query | SQL): Query
  /** SQLite's `execute`, for a query that returns rows and one that doesn't. */
  all?(query: Query | SQL): Query
  run?(query: Query | SQL): Query
  /** SQLite's drivers say whether they answer at once. */
  resultKind?: "sync" | "async"
  dialect: Dialect
  _?: { fullSchema?: Record<string, unknown> | undefined } | undefined
}

/** What Cloudflare D1 allows a request on its free plan. A batch counts as one. */
const mostD1Queries = 1000

// The most characters in one parameter: D1 takes values of up to 2 MB, and a character takes up to 3 bytes.
const maxSqliteText = 600_000
const maxRowsPerInsert = 1000

// How often a write is tried when the database keeps ending it for another one, and the longest wait after the first try.
const mostTries = 10
const longestWait = 10

// A row without a value never matches one of these.
const comparisons: ReadonlySet<string> = new Set(["eq", "lt", "lte", "gt", "gte"])

const isJsonField = (type: unknown) => type === "json" || type === "string[]" || type === "number[]"

/** What PostgreSQL and MySQL call a transaction that they ended so another could go on. */
const endedForAnother: ReadonlySet<unknown> = new Set(["40P01", "40001", "ER_LOCK_DEADLOCK"])

/**
 * Whether the database ended a write because it and another waited for each other, or changed the same rows. Nothing of
 * it was saved then. PlanetScale's driver only has MySQL's number for it, inside the message.
 */
function wasEndedForAnother(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false
  }
  const { code, cause, message } = error as Error & { code?: unknown }
  return endedForAnother.has(code) || message.includes("(errno 1213)") || wasEndedForAnother(cause)
}

/** Runs a write again when the database ended it for another one. */
const untilSaved =
  <Write, Result>(run: (write: Write) => Promise<Result>) =>
  async (write: Write): Promise<Result> => {
    for (let tries = 1; ; tries += 1) {
      try {
        return await run(write)
      } catch (error) {
        if (tries === mostTries || !wasEndedForAnother(error)) {
          throw error
        }
        await new Promise((resolve) => setTimeout(resolve, Math.random() * longestWait * tries))
      }
    }
  }

/**
 * Reads the number of affected rows from a MySQL write result: mysql2 returns a `[ResultSetHeader]` tuple with
 * `affectedRows`, and PlanetScale and other serverless drivers report `rowsAffected`.
 */
function getAffectedRowCount(result: unknown): number {
  const header: unknown = Array.isArray(result) ? result[0] : result
  const record = (header && typeof header === "object" ? header : {}) as Record<string, unknown>
  const affected = record.affectedRows ?? record.rowsAffected
  if (typeof affected !== "number" || !Number.isFinite(affected)) {
    throw new Error("The MySQL driver didn't report how many rows the write changed.")
  }
  return affected
}

/** What Drizzle's names for its inserts, updates and deletes start with. */
const writeKinds = { pg: "Pg", mysql: "MySql", sqlite: "SQLite" } as const

/** What a write returns of each row it changed, when only their number matters. */
const changedRow = { changed: sql`1` }

/** The rows of a PostgreSQL driver's answer, which some hand over as they are and others inside a result. */
function rowsOf(result: unknown): readonly unknown[] {
  const rows = Array.isArray(result) ? result : (result as { rows?: unknown } | undefined)?.rows
  if (!Array.isArray(rows)) {
    throw new Error("The PostgreSQL driver didn't return the rows that the write changed.")
  }
  return rows
}

/** Whether it's a transaction that Drizzle opened, which only those can undo. */
const isOpenTransaction = (database: object): database is Database => "rollback" in database

/** Whether an error, or one that caused it, has a text in its message. */
function mentions(error: unknown, text: string): boolean {
  return error instanceof Error && (error.message.includes(text) || mentions(error.cause, text))
}

/** Whether SQLite reads a value back from JSON as it was. A zero byte would end its text. */
function isKeptInJson(value: unknown): boolean {
  return (
    value === null ||
    Number.isSafeInteger(value) ||
    (typeof value === "string" && !value.includes("\0") && !/\p{Surrogate}/u.test(value))
  )
}

const unique = <T>(items: readonly T[]): T[] => [...new Set(items)]

function chunk<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = []
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size))
  }
  return chunks
}

async function readOne(query: PromiseLike<unknown>): Promise<Row | null> {
  const rows = (await query) as Row[]
  return rows[0] ?? null
}

async function sequence(queries: readonly PromiseLike<unknown>[]): Promise<unknown[]> {
  const results: unknown[] = []
  for (const query of queries) {
    results.push(await query)
  }
  return results
}

/** A batch write that runs as one statement. */
type SingleWrite = Exclude<ColumnWrite, { type: "createMany" }>

/** An update of rows that are found by their ids, as the JSON of those ids and then each value. */
interface UpdateById {
  write: SingleWrite
  table: string
  /** What else its rows have to match. */
  where: readonly ColumnWhere[]
  /** The columns it sets, in the order of their values. */
  columns: string[]
  /** Its table, its columns and its conditions, which updates have to share to go together. */
  shape: string
  ids: string[]
  text: string
}

/** Updates that one statement makes, with the ids in all of them and the length of their text. */
interface JoinedUpdates {
  updates: [UpdateById, ...UpdateById[]]
  ids: Set<string>
  length: number
}

/** Writes of a batch that go together, or a write alone. */
type WriteGroup = { write: ColumnWrite } | JoinedUpdates

/** Adds an update to some others, unless one of its rows is in them, or they're about something else, or too large. */
function join(group: JoinedUpdates, update: UpdateById): boolean {
  const length = group.length + update.text.length + 1
  if (update.shape !== group.updates[0].shape || update.ids.some((id) => group.ids.has(id)) || length > maxSqliteText) {
    return false
  }
  group.updates.push(update)
  update.ids.forEach((id) => group.ids.add(id))
  group.length = length
  return true
}

function runWrite(driver: AdapterDriver, write: ColumnWrite): Promise<WriteResult> {
  switch (write.type) {
    case "create":
      return driver.create(write)
    case "createMany":
      return driver.createMany(write).then((rows) => rows.length)
    case "update":
      return driver.update(write)
    case "updateMany":
      return driver.updateMany(write)
    case "incrementOne":
      return driver.incrementOne(write)
    case "deleteMany":
      return driver.deleteMany(write)
  }
}

/** Whether a condition is that a column has one of some values. */
const isOneOf = (where: ColumnWhere) =>
  where.type === "field" && (where.operator === "in" || (where.operator === "eq" && where.value !== null))

/** Whether a condition names what a row belongs to, such as the tasks of a project. */
const namesOwner = (where: ColumnWhere): boolean =>
  where.type === "field" && where.isReference === true && isOneOf(where)

/** Whether an index finds the rows that a condition is about, so the others aren't read. */
const usesIndex = (where: ColumnWhere): boolean =>
  where.type === "field" ? where.isIndexed === true && isOneOf(where) : isAboutFew(where)

/**
 * Whether a condition on another row is about few of them, so they're found first: rows that point to this one, or ones
 * found by what they belong to or by what points to them, however many rows further. Not when it says there are many,
 * or when finding them would read their whole table while an index has those of each row.
 */
function isAboutFew(where: ColumnWhere): boolean {
  if (where.type !== "related") {
    return false
  }
  if (where.isMany !== undefined) {
    return !where.isMany
  }
  const isFound = where.isPointedTo ? usesIndex : (item: ColumnWhere) => namesOwner(item) || isAboutFew(item)
  return (
    (where.isPointedTo && !where.isIndexed) || where.where.some((item) => item.connector === "AND" && isFound(item))
  )
}

/** Whether one of some conditions finds the rows by an index, whatever the others are. */
const findRows = (where: readonly ColumnWhere[]): boolean =>
  where.some((item) => item.connector === "AND" && usesIndex(item))

/** Where a condition is. */
interface Nesting {
  /** How many rows away it is from the one it's for. */
  depth?: number
  /** Whether that's one row that's found already. */
  isOneRow?: boolean
  /** What else finds the rows by an index: another condition on them, or the row that they're looked up for. */
  foundBy?: "condition" | "row" | undefined
}

/** Whether a condition reads other rows, which a write before it can change. */
const readsOthers = (where: ColumnWhere): boolean =>
  where.type === "related" || (where.type === "anyOf" && where.lists.some((list) => list.some(readsOthers)))

const nameOfClass = (value: object | undefined) =>
  (value?.constructor as { [entityKind]?: string } | undefined)?.[entityKind]

/** Creates a database adapter for a Drizzle database. */
export function drizzleAdapter(db: DrizzleDatabase, config: DrizzleAdapterConfig): DatabaseAdapterFactory {
  const root = db as unknown as Database
  const { provider } = config
  if (provider === "mysql" && config.generateId === false) {
    throw new Error("MySQL can't return a created row without its id, so drizzleAdapter can't use generateId: false.")
  }
  const { queriesPerRequest } = config.limits ?? {}
  if (queriesPerRequest !== undefined && !(queriesPerRequest >= 1)) {
    throw new Error(
      "drizzleAdapter's `limits.queriesPerRequest` is the number of queries a request can make, so at least 1."
    )
  }

  function resolveTable(name: string) {
    return (config.schema ?? root._?.fullSchema)?.[name]
  }
  function getTable(name: string): Table {
    const table = resolveTable(name)
    if (!is(table, Table)) {
      throw new Error(
        `The Drizzle schema has no "${name}" table. Generate it with better-apps generate and pass the schema to drizzleAdapter.`
      )
    }
    return table
  }

  function getColumn(table: Table, name: string, key: string): Column {
    const column = getTableColumns(table)[key]
    if (!column) {
      throw new Error(`The "${name}" table has no "${key}" column. Regenerate the schema with better-apps generate.`)
    }
    return column
  }

  // Has MySQL read a table by the index of what a condition on another row finds first, when nothing else finds its rows.
  // It can start with every row of the table otherwise. MySQL only warns when a database doesn't have the index.
  function indexHint(table: Table, name: string, alias: string, where: readonly ColumnWhere[]): SQL {
    const all = where.filter((item) => item.connector === "AND")
    if (provider !== "mysql" || all.some((item) => item.type === "field" && usesIndex(item))) {
      return sql``
    }
    const columns = all.flatMap((item) =>
      item.type === "related" && isAboutFew(item) ? [getColumn(table, name, item.column).name] : []
    )
    const names = getTableConfig(table as MySqlTable).indexes.flatMap(({ config: { name: index, columns: keys } }) =>
      is(keys[0], Column) && columns.includes(keys[0].name) ? [sql.identifier(index)] : []
    )
    return names.length > 0 ? sql`/*+ INDEX(${sql.identifier(alias)} ${sql.join(names, sql`, `)}) */ ` : sql``
  }

  // A condition on another row. The other table gets an alias, since it can be the same one. The row this one points to
  // is looked up by its id, as an EXISTS. Rows that point here are found first, by their own conditions, as an IN: there
  // can be many of this row's kind and few of theirs, such as the projects someone commented on. A row this one points
  // to is found first too when it goes by rows that point to it, such as the tasks of those projects, or by what it
  // belongs to, such as the comments on the tasks of one project. When a condition says that very many rows can match, each
  // of this row's kind is checked for one.
  //
  // MySQL turns these into joins, and can then start from the wrong table. A hint keeps it from doing that when one row
  // is all that's looked at, `isOneRow`, or it would go through everyone on each date of a class to find one booking. The
  // row this one points to gets it too, since there's one for each. Rows that point here don't: when few of them match,
  // such as the dates in one room, starting from them is better, and MySQL can tell.
  function relatedCondition(
    column: Column,
    where: Extract<ColumnWhere, { type: "related" }>,
    { depth = 0, isOneRow = false }: Nesting
  ): SQL {
    const other = aliasedTable(getTable(where.table), `related${depth}`)
    const related = getColumn(other, where.table, where.relatedColumn)
    const isFirst = isAboutFew(where) && !(isOneRow && where.isIndexed)
    const foundBy = !isFirst && where.isIndexed ? "row" : undefined
    const matches = whereClause(other, where.table, where.where, { depth: depth + 1, isOneRow, foundBy })
    const isChecked = provider === "mysql" && (isOneRow || !(isFirst || where.isPointedTo))
    const hint = isChecked ? sql`/*+ NO_SEMIJOIN() */ ` : sql``
    if (isFirst) {
      const index = isOneRow ? hint : indexHint(other, where.table, `related${depth}`, where.where)
      const found = root
        .select({ found: sql`${index}${related}` })
        .from(other)
        .where(matches) as unknown as SQL
      return sql`${column} in ${found}`
    }
    const isThere = exists(
      root
        .select({ found: sql`${hint}1` })
        .from(other)
        .where(and(eq(related, column), matches)) as unknown as SQL
    )
    // Newer versions of SQLite turn an EXISTS into a join, which they run after every other condition, also after one
    // that costs far more, such as the one that keeps the first row of each. The plus keeps it where it's written.
    return provider === "sqlite" ? sql`+${isThere}` : isThere
  }

  // The values of an `in` or `not_in`, each its own parameter, or for a long list in SQLite one JSON text with them all.
  function asValues(column: Column, values: unknown[], each = sql`value`): unknown[] | SQL {
    if (provider !== "sqlite" || values.length <= maxSqliteListed) {
      return values
    }
    const bound = values.map((value) => (value === null ? null : column.mapToDriverValue(value)))
    const isPlain = bound.every((value) => value === null || typeof value === "string" || Number.isSafeInteger(value))
    return isPlain ? sql`(select ${each} from json_each(${JSON.stringify(bound)}))` : values
  }

  function condition(table: Table, name: string, where: ColumnWhere, nesting: Nesting): SQL {
    if (where.type === "anyOf") {
      const lists = where.lists.map((list) => whereClause(table, name, list, nesting) ?? sql`true`)
      return someOf(lists) ?? sql`false`
    }
    const column = getColumn(table, name, where.column)
    if (where.type === "related") {
      return relatedCondition(column, where, nesting)
    }
    if (where.type === "json") {
      return jsonValueIn(column, where.path, where.values, provider)
    }
    const compared = comparison(column, where)
    // Without statistics, SQLite takes every index for as good as another. It can look for one row among everything an
    // organization has then, or start from all the rows without a value. The plus keeps it from the column's index.
    const isWorse = nesting.foundBy === "row" || (nesting.foundBy === "condition" && where.value === null)
    const canUseIndex = where.isIndexed && (where.operator === "eq" || where.operator === "in")
    return provider === "sqlite" && canUseIndex && isWorse ? sql`+${compared}` : compared
  }

  function comparison(column: Column, { value, operator, mode, isJson }: Extract<ColumnWhere, { type: "field" }>): SQL {
    const insensitive =
      mode === "insensitive" &&
      (typeof value === "string" || (Array.isArray(value) && value.every((item) => typeof item === "string")))
    const likeMode = insensitive ? "insensitive" : "sensitive"
    // Use the column encoder before lowering JSON strings, including their quotes.
    const lower = (expression: unknown) =>
      isJson && provider === "pg" ? sql`LOWER(${expression}::jsonb::text)` : sql`LOWER(${expression})`
    const lowerValue = (item: unknown) => lower(isJson ? sql.param(item, column) : item)
    // Apply the binary collation to the parameter so MySQL can still use the column index.
    const operand = (item: unknown) =>
      provider === "mysql" && typeof item === "string" ? sql`${sql.param(item, column)} COLLATE utf8mb4_bin` : item
    switch (operator) {
      case "in":
      case "not_in": {
        const compare = operator === "in" ? inArray : notInArray
        const items = value as unknown[]
        if (insensitive) {
          const list = asValues(column, items, sql`LOWER(value)`)
          return compare(lower(column), Array.isArray(list) ? list.map(lowerValue) : list)
        }
        if (isJson && provider === "mysql") {
          // MySQL does not support IN for JSON. Keep the column's encoder for each parameter.
          const matches =
            someOf(items.map((item) => sql`CAST(${column} AS JSON) = CAST(${sql.param(item, column)} AS JSON)`)) ??
            sql`false`
          return operator === "in" ? matches : sql`NOT (${matches})`
        }
        if (isJson && provider === "pg") {
          // Cast json columns as well as jsonb without losing the column's parameter encoder.
          return compare(
            sql`${column}::jsonb`,
            items.map((item) => sql.param(item, column))
          )
        }
        return compare(column, asValues(column, provider === "mysql" ? items.map(operand) : items) as SQL)
      }
      case "contains":
      case "starts_with":
      case "ends_with": {
        if (provider === "sqlite") {
          return sqliteTextMatch(column, String(value), operator, likeMode)
        }
        const text = escapeLikePattern(String(value))
        const pattern = `${operator === "starts_with" ? "" : "%"}${text}${operator === "ends_with" ? "" : "%"}`
        return escapedLike(column, pattern, provider, likeMode)
      }
      case "lt":
      case "lte":
      case "gt":
      case "gte":
      case "ne":
      case "eq": {
        if (value === null && (operator === "eq" || operator === "ne")) {
          return operator === "eq" ? isNull(column) : isNotNull(column)
        }
        const compare = { lt, lte, gt, gte, ne, eq }[operator]
        return insensitive ? compare(lower(column), lowerValue(value)) : compare(column, operand(value))
      }
    }
  }

  // The conditions of a whole statement, which has some `others` of the parameters that D1 takes. Every statement's go
  // through this, so none of them has more. On other databases they stay as they are.
  const fitted = (clause: SQL | undefined, others?: number) =>
    clause && provider === "sqlite" ? withinSqlite(root.dialect, clause, others).query : clause

  // Conditions joined with AND must all match, and when there are OR conditions, at least one of them must too.
  function whereClause(
    table: Table,
    name: string,
    where: readonly ColumnWhere[],
    around: Nesting = {}
  ): SQL | undefined {
    const nesting = { ...around, foundBy: around.foundBy ?? (findRows(where) ? "condition" : undefined) }
    const all = where.filter((item) => item.connector === "AND").map((item) => condition(table, name, item, nesting))
    const any = where.filter((item) => item.connector === "OR").map((item) => condition(table, name, item, nesting))
    return everyOf([...all, someOf(any)])
  }

  // MySQL can't change a table that a condition of the same write reads, which one on another row can lead back to. The
  // rows are found first, and DISTINCT keeps MySQL from joining the two steps into one again.
  function mysqlWriteClause(table: Table, name: string, where: readonly ColumnWhere[]): SQL | undefined {
    const clause = whereClause(table, name, where)
    if (!where.some(readsOthers)) {
      return clause
    }
    const id = getColumn(table, name, "id")
    const found = root
      .selectDistinct({ id: sql`${id}`.as("id") })
      .from(table)
      .where(clause) as unknown as SQL
    return sql`${id} in (select ${sql.identifier("id")} from ${found} as ${sql.identifier("found")})`
  }

  // Rows after a cursor: for some sort key, every earlier key equals the cursor's value and this key passes it. With
  // several keys, the first one's own condition comes before that, or databases read an index from its start.
  function afterClause(table: Table, name: string, sortBy: readonly ColumnSort[], after: readonly unknown[]) {
    const passes = or(
      ...sortBy.map((key, index) =>
        and(
          ...sortBy.slice(0, index).map((previous, j) => eq(getColumn(table, name, previous.column), after[j])),
          (key.direction === "asc" ? gt : lt)(getColumn(table, name, key.column), after[index])
        )
      )
    )
    const [first, second] = sortBy
    if (!first || !second) {
      return passes
    }
    return and((first.direction === "asc" ? gte : lte)(getColumn(table, name, first.column), after[0]), passes)
  }

  // Whether a row comes before another one in the order of the sort keys, when both match. A missing value has a place in
  // it too, which is the last on PostgreSQL and the first on the others.
  function comesBefore(
    earlier: Table,
    table: Table,
    name: string,
    { keys, where }: { keys: readonly ColumnSort[]; where: readonly ColumnWhere[] }
  ) {
    const isSet = (column: string) =>
      getColumn(table, name, column).notNull ||
      where.some(
        (item) =>
          item.type === "field" &&
          item.connector === "AND" &&
          item.column === column &&
          item.value !== null &&
          comparisons.has(item.operator)
      )
    const columns = keys.map(({ column, direction }) => {
      const [one, other] = [getColumn(earlier, name, column), getColumn(table, name, column)]
      const isSmaller = (direction === "asc" ? lt : gt)(one, other)
      if (isSet(column)) {
        return { isSame: eq(one, other), isBefore: isSmaller }
      }
      const isMissingFirst = (direction === "asc") === (provider !== "pg")
      return {
        isSame: or(eq(one, other), and(isNull(one), isNull(other))),
        isBefore: or(
          isSmaller,
          isMissingFirst ? and(isNull(one), isNotNull(other)) : and(isNotNull(one), isNull(other))
        )
      }
    })
    const passes = or(
      ...columns.map(({ isBefore }, index) => and(...columns.slice(0, index).map(({ isSame }) => isSame), isBefore))
    )
    // An index on the first key can only stop at the row with a condition on that key alone, and not with an OR.
    const [first] = keys
    if (!first || !isSet(first.column)) {
      return passes
    }
    const [one, other] = [getColumn(earlier, name, first.column), getColumn(table, name, first.column)]
    return and((first.direction === "asc" ? lte : gte)(one, other), passes)
  }

  // Keeps the first row for each value of a column, in the order of the sort keys. A row is left out when one before it
  // has the same value and matches too, wherever a page starts, so no value comes back on a later page.
  function firstOfEach(
    table: Table,
    name: string,
    column: string,
    {
      where,
      matchAny,
      sortBy
    }: { where: readonly ColumnWhere[]; matchAny: ColumnWhere[][] | undefined; sortBy: readonly ColumnSort[] }
  ): SQL {
    const earlier = aliasedTable(table, "earlier")
    const isSorted = sortBy.some((key) => key.column === "id")
    const keys: readonly ColumnSort[] = isSorted ? sortBy : [...sortBy, { column: "id", direction: "asc" }]
    const matchesAll = !matchAny || matchAny.some((list) => list.length === 0)
    // The rows with the same value are found first, and few have one, so the rest is asked of one row at a time.
    const matches = (list: readonly ColumnWhere[]) =>
      whereClause(earlier, name, list, { isOneRow: true, foundBy: "row" })
    return notExists(
      root
        .select({ found: sql`1` })
        .from(earlier)
        .where(
          and(
            eq(getColumn(earlier, name, column), getColumn(table, name, column)),
            comesBefore(earlier, table, name, { keys, where }),
            matches(where),
            matchesAll ? undefined : someOf(matchAny.map(matches))
          )
        ) as unknown as SQL
    )
  }

  // SQLite and MySQL accept OFFSET only after LIMIT.
  const limitFor = (limit: number | undefined, offset: number | undefined) =>
    limit ?? (offset !== undefined && provider !== "pg" ? Number.MAX_SAFE_INTEGER : undefined)

  const order = (key: ColumnSort, column: Column | SQL) => (key.direction === "desc" ? desc : asc)(column)

  // Finds the ids of the rows that match any of several lists, as a UNION of a query for each. Written as one query
  // with OR, databases tend to read far more rows than match. Each query stops at the page's last row, and so does the
  // union. SQLite gets more than one of them when they don't fit in a statement.
  function idsOfAny(
    table: Table,
    name: string,
    lists: readonly { clause: SQL | undefined; hint: SQL }[],
    { sortBy, last }: { sortBy: readonly ColumnSort[]; last: number | undefined }
  ): SQL[] {
    const id = getColumn(table, name, "id")
    // Sort keys are selected under positional names, which the union can sort by.
    const keys = sortBy.map((key, index) => [`key${index}`, getColumn(table, name, key.column)] as const)
    const keyed = Object.fromEntries(keys.map(([alias, column]) => [alias, sql`${column}`.as(alias)]))
    const parts = lists.map(({ clause, hint }, index) => {
      let query = root
        .select({ id: sql`${hint}${id}`.as("id"), ...keyed })
        .from(table)
        .where(clause)
      if (last !== undefined) {
        query = sortBy.length ? query.orderBy(...sortBy.map((key, j) => order(key, keys[j]![1]))) : query
        query = query.limit(last)
      }
      return sql`select * from ${query as unknown as SQL} as ${sql.identifier(`part${index}`)}`
    })
    const sorted =
      sortBy.length && last !== undefined
        ? sql` order by ${sql.join(
            sortBy.map((key, index) => order(key, sql`${sql.identifier(`key${index}`)}`)),
            sql`, `
          )}`
        : undefined
    const union = sql`${unionOf(parts)}${sorted}${last === undefined ? undefined : sql` limit ${last}`}`
    const found = sql`select ${sql.identifier("id")} from (${union}) as ${sql.identifier("found")}`
    const { query, fits } = provider === "sqlite" ? withinSqlite(root.dialect, found) : { query: found, fits: true }
    if (fits || lists.length === 1) {
      return [query]
    }
    const half = Math.ceil(lists.length / 2)
    return [lists.slice(0, half), lists.slice(half)].flatMap((some) => idsOfAny(table, name, some, { sortBy, last }))
  }

  function selection(table: Table, name: string, select: readonly string[] | undefined) {
    return select?.length ? Object.fromEntries(select.map((key) => [key, getColumn(table, name, key)])) : undefined
  }

  function nativeFields(table: Table, name: string, select: string[] | undefined, joins: ColumnJoin[]) {
    const fields: Record<string, unknown> = { ...(selection(table, name, select) ?? getTableColumns(table)) }
    for (const [i, join] of joins.entries()) {
      if (!join.limit) {
        continue
      }
      const child = getTable(join.table)
      const columns = Object.values(getTableColumns(child))
      const names = sql.join(
        columns.map((col) => sql.identifier(col.name)),
        sql`, `
      )
      const outer = sql`${sql.identifier(getTableName(table))}.${sql.identifier(getColumn(table, name, join.from).name)}`
      const target = sql.identifier(getColumn(child, join.table, join.to).name)
      const page = sql`(select ${names} from ${child} as nested where nested.${target}=${outer} limit ${sql.raw(String(join.limit))}) as child_page`
      let aggregate = sql`json_group_array(json_array(${names}))`
      if (provider === "pg") {
        aggregate = sql`json_agg(json_build_array(${names}))`
      }
      if (provider === "mysql") {
        aggregate = sql`JSON_ARRAYAGG(json_array(${names}))`
      }
      fields["__relation_" + i] = sql`(select ${aggregate} from ${page})`
    }
    return fields
  }
  function unpack(row: Row, joins: ColumnJoin[]) {
    if (!joins.length) {
      return row
    }
    const nested = joins.map(({ table }, i) => {
      const value = row["__relation_" + i]
      const values: unknown[][] = typeof value === "string" ? JSON.parse(value) : ((value as unknown[][] | null) ?? [])
      const keys = Object.entries(getTableColumns(getTable(table)))
      return values.map((items) =>
        Object.fromEntries(
          keys.map(([key, column], index) => {
            const cell = items[index]
            if (cell === null) {
              return [key, cell]
            }
            return [key, column.mapFromDriverValue(cell)]
          })
        )
      )
    })
    return Object.assign(row, { [joinedRows]: nested })
  }

  // Pins a write to the first matching row. The guard is repeated on the write itself: under READ COMMITTED,
  // PostgreSQL re-checks an UPDATE's own WHERE after waiting on a concurrent writer, but not an uncorrelated
  // subquery's, so without it every waiting compare-and-swap would succeed once the first committed.
  function firstRow(database: Database, table: Table, name: string, clause: SQL | undefined): SQL {
    const id = getColumn(table, name, "id")
    const first = database.select({ id }).from(table).where(clause).limit(1)
    return and(clause, inArray(id, first as unknown as SQL)) as SQL
  }

  function assignments(table: Table, name: string, increment: Record<string, number>, set: Row): Row {
    const values: Row = { ...set }
    for (const [key, delta] of Object.entries(increment)) {
      values[key] = sql`COALESCE(${getColumn(table, name, key)}, 0) + ${delta}`
    }
    return values
  }

  // The query a write runs on PostgreSQL and SQLite. Counts come from returned ids, so they don't depend on how each
  // driver reports affected rows.
  function writeQuery(database: Database, write: SingleWrite): Query {
    const table = getTable(write.table)
    if (write.type === "create") {
      return database.insert(table).values(write.data).returning()
    }
    const clause = whereClause(table, write.table, write.where)
    const id = getColumn(table, write.table, "id")
    switch (write.type) {
      case "update":
        return database
          .update(table)
          .set(write.update)
          .where(fitted(firstRow(database, table, write.table, clause), Object.keys(write.update).length))
          .returning()
      case "incrementOne": {
        const assigned = assignments(table, write.table, write.increment, write.set)
        return database
          .update(table)
          .set(assigned)
          .where(fitted(firstRow(database, table, write.table, clause), Object.keys(assigned).length))
          .returning()
      }
      case "updateMany":
        return database
          .update(table)
          .set(write.update)
          .where(fitted(clause, Object.keys(write.update).length))
          .returning({ id })
      case "deleteMany":
        return database.delete(table).where(fitted(clause)).returning({ id })
    }
  }

  // The rows of each insert into a table: on SQLite, as many as fit D1's limit of bound parameters. Drizzle writes a
  // value that's left out as NULL, which takes no parameter, unless the column has a default to use instead.
  function rowsOfInserts(table: Table, data: readonly Row[]): Row[][] {
    if (provider === "pg") {
      const width = Object.keys(getTableColumns(table)).length
      return chunk(data, Math.min(maxRowsPerInsert, Math.max(1, Math.floor(30000 / width))))
    }
    if (provider !== "sqlite") {
      return chunk(data, maxRowsPerInsert)
    }
    const columns = Object.entries(getTableColumns(table))
    const inserts: Row[][] = []
    let left = 0
    for (const row of data) {
      const bound = columns.filter(([name, { hasDefault }]) => hasDefault || (row[name] ?? null) !== null)
      if (inserts.length === 0 || bound.length > left) {
        inserts.push([])
        left = maxSqliteParameters
      }
      inserts.at(-1)?.push(Object.fromEntries(bound.map(([name]) => [name, row[name]])))
      left -= bound.length
    }
    return inserts
  }

  // Many rows as JSON, in as few parameters as D1 has room for, or `null` when JSON can't hold one of their values. An
  // insert from JSON names every column, so one with a default needs a value in every row.
  function jsonOfInserts(columns: readonly [string, Column][], data: readonly Row[]): string[] | null {
    const parts: string[] = []
    for (const row of data) {
      const values = columns.map(([name, column]) => {
        const value = row[name] === undefined && !column.hasDefault ? null : row[name]
        return value === null || value === undefined ? value : column.mapToDriverValue(value)
      })
      const text = JSON.stringify(values)
      if (text.length > maxSqliteText || !values.every(isKeptInJson)) {
        return null
      }
      const last = parts.at(-1)
      if (last === undefined || last.length + text.length >= maxSqliteText) {
        parts.push(text)
      } else {
        parts[parts.length - 1] = `${last},${text}`
      }
    }
    return parts.map((part) => `[${part}]`)
  }

  // The inserts that create some rows on PostgreSQL and SQLite. D1 limits the parameters in a statement, so rows that
  // need several inserts go to SQLite as JSON, which is one parameter for all of them.
  function insertQueries(database: Database, table: Table, data: readonly Row[], fields?: Record<string, Column>) {
    if (provider === "pg" && data.length >= 30) {
      const batches = postgresInserts(table, data)
      if (batches) {
        return batches.map((select) => database.insert(table).select(select).returning(fields))
      }
    }
    const inserts = rowsOfInserts(table, data)
    if (provider === "sqlite" && inserts.length > 1) {
      // Drizzle leaves out the columns that the database works out.
      const isWritten = ({ generated }: Column) => generated === undefined || generated.type === "byDefault"
      const columns = Object.entries(getTableColumns(table)).filter(([, column]) => isWritten(column))
      const values = columns.map((_, index) => sql.raw(`json_extract(value, '$[${index}]')`))
      const parts = jsonOfInserts(columns, data)
      if (parts) {
        return parts.map((part) =>
          database
            .insert(table)
            .select(sql`select ${sql.join(values, sql`, `)} from json_each(${part})`)
            .returning(fields)
        )
      }
    }
    return inserts.map((rows) => database.insert(table).values(rows).returning(fields))
  }

  // An update that finds its rows by their ids, or `null` when it's another write or JSON can't hold it.
  function updateById(write: ColumnWrite): UpdateById | null {
    const [where, ...others] = write.type === "updateMany" ? write.where : []
    if (
      write.type !== "updateMany" ||
      where?.type !== "field" ||
      where.column !== "id" ||
      where.mode === "insensitive" ||
      (where.connector === "OR" && others.length > 0) ||
      // The write before it can change another row that this one goes by.
      others.some(readsOthers) ||
      // The next write can be about the id that this one gives a row, or take the unique number that it sets free.
      write.setsKey
    ) {
      return null
    }
    const listed = where.operator === "in" ? where.value : where.operator === "eq" && [where.value]
    const ids = Array.isArray(listed) ? unique(listed) : null
    const table = getTable(write.table)
    const set = Object.entries(write.update).filter(([, value]) => value !== undefined)
    const values = set.map(([name, value]) =>
      value === null ? null : getColumn(table, write.table, name).mapToDriverValue(value)
    )
    const idColumn = getColumn(table, write.table, "id")
    // A column of the app's own type can keep an id as something else than the text it is here.
    if (
      !ids?.every((id) => typeof id === "string" && idColumn.mapToDriverValue(id) === id) ||
      ![...ids, ...values].every(isKeptInJson)
    ) {
      return null
    }
    const columns = set.map(([name]) => name)
    return {
      write,
      table: write.table,
      where: others,
      columns,
      shape: JSON.stringify([write.table, columns, others], (_key, value: unknown) =>
        typeof value === "bigint" ? `${value}n` : value
      ),
      ids,
      text: JSON.stringify([ids, ...values])
    }
  }

  // Updates that follow each other go in as one on SQLite when each finds its rows by id, and they set the same columns
  // and share any other conditions. It's a lot faster, such as for moving a class, which sets another time on each date.
  function groupWrites(writes: readonly ColumnWrite[]): WriteGroup[] {
    const groups: WriteGroup[] = []
    for (const write of writes) {
      const update = provider === "sqlite" ? updateById(write) : null
      const last = groups.at(-1)
      if (!update) {
        groups.push({ write })
      } else if (!last || !("updates" in last) || !join(last, update)) {
        groups.push({ updates: [update], ids: new Set(update.ids), length: update.text.length })
      }
    }
    return groups
  }

  function updateQuery(database: Database, updates: readonly [UpdateById, ...UpdateById[]]): Query {
    const [{ table: name, columns, where }] = updates
    const table = getTable(name)
    const id = getColumn(table, name, "id")
    const [set, row] = [sql.identifier("set"), sql.identifier("row")]
    const text = `[${updates.map((update) => update.text).join()}]`
    return database
      .update(table)
      .set(
        Object.fromEntries(
          columns.map((column, index) => [column, sql`json_extract(${set}.value, ${sql.raw(`'$[${index + 1}]'`)})`])
        )
      )
      .from(sql`json_each(${text}) as ${set}, json_each(${set}.value, '$[0]') as ${row}`)
      .where(fitted(and(sql`${id} = ${row}.value`, whereClause(table, name, where))))
      .returning({ id })
  }

  function readWrite(write: SingleWrite, result: unknown): WriteResult {
    const rows = result as Row[]
    return write.type === "updateMany" || write.type === "deleteMany" ? rows.length : (rows[0] ?? null)
  }

  /** Runs a query on a driver that answers at once. */
  const runNow = (query: Query): unknown => query.prepare().execute().sync()

  function isWrite(query: unknown): query is Query {
    const kind = typeof query === "object" && query !== null ? nameOfClass(query) : undefined
    return ["Insert", "Update", "Delete"].some((name) => kind === `${writeKinds[provider]}${name}`)
  }

  /** Runs a query of the app's in a transaction, and returns how many rows it changed. */
  async function countChanged(tx: Database, query: Query): Promise<number> {
    switch (provider) {
      case "mysql":
        return getAffectedRowCount(await tx.execute!(query))
      case "pg":
        return rowsOf(await tx.execute!(query.returning(changedRow))).length
      case "sqlite":
        return ((await tx.all!(query.returning(changedRow))) as unknown[]).length
    }
  }

  /**
   * A write and what makes the whole batch fail when it changed no row: text that the database can't read, and then
   * names in its error. The query has the text in two parts, so an error that only quotes the query doesn't match.
   */
  function unlessUnchanged(database: Database, query: Query): { queries: Query[]; complaint: string } {
    const [start, end] = ["better-apps-unchanged-", crypto.randomUUID()]
    const text = sql.raw(`'${start}' || '${end}'`)
    const queries =
      provider === "pg"
        ? [
            database.execute!(
              sql`with "change" as ${query.returning(changedRow)} select cast((select ${text} where not exists (select 1 from "change")) as integer)`
            )
          ]
        : [query, database.all!(sql`select case when changes() = 0 then json_extract('{}', ${text}) end`)]
    return { queries, complaint: start + end }
  }

  function createDriver(database: Database, inTransaction: boolean): AdapterDriver {
    // A database can be one that's only there during a request, so nothing asks what it is before.
    const hasBatch = () => typeof database.batch === "function" && config.batch !== false

    async function transaction<T>(run: (tx: Database) => Promise<T>): Promise<T> {
      if (!database.transaction) {
        throw new Error("This Drizzle driver has neither transactions nor batch(), so writes can't be made atomic.")
      }
      return database.transaction(run)
    }

    // Runs queries as one atomic unit: D1, libSQL and other drivers with batch() send them together, and the rest run
    // them in a transaction. A single statement is atomic on its own. A driver that answers at once ends its transaction
    // when the function returns, so nothing in there can wait.
    async function runAtomic(build: (database: Database) => Query[]): Promise<unknown[]> {
      const queries = build(database)
      if (queries.length === 0) {
        return []
      }
      if (inTransaction || queries.length === 1) {
        return sequence(queries)
      }
      if (hasBatch()) {
        return database.batch!(queries)
      }
      if (database.resultKind === "sync") {
        return database.transaction!(() => queries.map(runNow))
      }
      return transaction((tx) => sequence(build(tx)))
    }

    // MySQL has no UPDATE ... RETURNING. The row is held under SELECT ... FOR UPDATE inside a transaction, so
    // concurrent writers wait, then it's read back by id.
    async function updateLocked(name: string, where: readonly ColumnWhere[], values: (table: Table) => Row) {
      const table = getTable(name)
      const clause = whereClause(table, name, where)
      const id = getColumn(table, name, "id")
      const run = async (tx: Database) => {
        const target = await readOne(tx.select().from(table).where(clause).for("update").limit(1))
        if (!target) {
          return null
        }
        const changes = values(table)
        await tx.update(table).set(changes).where(eq(id, target.id))
        return readOne(
          tx
            .select()
            .from(table)
            .where(eq(id, changes.id ?? target.id))
            .limit(1)
        )
      }
      return inTransaction ? run(database) : transaction(run)
    }

    // A createMany runs as one insert per group of rows that fits, and reports how many rows it made.
    function queriesOf(database: Database, group: WriteGroup): Query[] {
      if ("updates" in group && group.updates.length > 1) {
        return [updateQuery(database, group.updates)]
      }
      const { write } = "updates" in group ? group.updates[0] : group
      if (write.type !== "createMany") {
        return [writeQuery(database, write)]
      }
      const table = getTable(write.table)
      const id = getColumn(table, write.table, "id")
      return insertQueries(database, table, write.data, { id })
    }

    const driver: AdapterDriver = {
      async create(write) {
        if (provider !== "mysql") {
          const row = await readOne(writeQuery(database, { type: "create", ...write }))
          if (!row) {
            throw new Error(`The database didn't return the created "${write.table}" row.`)
          }
          return row
        }
        const table = getTable(write.table)
        await database.insert(table).values(write.data)
        const row = await readOne(
          database
            .select()
            .from(table)
            .where(eq(getColumn(table, write.table, "id"), write.data.id))
            .limit(1)
        )
        if (!row) {
          throw new Error(`The created "${write.table}" row couldn't be read back.`)
        }
        return row
      },
      async createMany({ table: name, data }) {
        const table = getTable(name)
        if (provider !== "mysql") {
          const results = await runAtomic((database) => insertQueries(database, table, data))
          return (results as Row[][]).flat()
        }
        await runAtomic((database) => rowsOfInserts(table, data).map((rows) => database.insert(table).values(rows)))
        const id = getColumn(table, name, "id")
        const found = new Map<unknown, Row>()
        for (const ids of chunk(
          data.map((row) => row.id),
          maxRowsPerInsert
        )) {
          for (const row of (await database.select().from(table).where(inArray(id, ids))) as Row[]) {
            found.set(row.id, row)
          }
        }
        return data.map((row) => found.get(row.id)).filter((row): row is Row => row !== undefined)
      },
      async findOne({ table: name, where, select, joins = [] }) {
        const table = getTable(name)
        const row = await readOne(
          database
            .select(joins.length ? nativeFields(table, name, select, joins) : selection(table, name, select))
            .from(table)
            .where(fitted(whereClause(table, name, where)))
            .limit(1)
        )
        return row ? unpack(row, joins) : null
      },
      async findMany({ table: name, where, matchAny, distinct, sortBy, after, limit, offset, select, joins = [] }) {
        const table = getTable(name)
        const foundBy = (isFound = false): Nesting => ({ foundBy: isFound ? "condition" : undefined })
        const clause = and(
          whereClause(table, name, where, foundBy(matchAny?.every(findRows))),
          after ? afterClause(table, name, sortBy, after) : undefined
        )
        // It reads other rows for each row, so SQLite gets it last and only does that for rows that match.
        const isFirst =
          distinct === undefined ? undefined : firstOfEach(table, name, distinct, { where, matchAny, sortBy })
        const listed = (matchAny ?? []).map((list) => whereClause(table, name, list, foundBy(findRows(where))))
        let found: SQL | undefined
        if (matchAny && matchAny.length > 1) {
          // Each of the queries has these.
          const [matches, first] = [clause, isFirst].map((part) =>
            part && provider === "sqlite" ? written(root.dialect, part) : part
          )
          const lists = listed.map((one, index) => ({
            clause: and(matches, one, first),
            hint: indexHint(table, name, getTableName(table), [...where, ...matchAny[index]!])
          }))
          const last = limit === undefined ? undefined : limit + (offset ?? 0)
          const id = getColumn(table, name, "id")
          const queries = idsOfAny(table, name, lists, { sortBy, last })
          if (queries.length === 1) {
            found = sql`${id} in (${queries[0]})`
          } else {
            const pages = await Promise.all(
              queries.map(
                async (query) =>
                  (await database
                    .select({ id })
                    .from(table)
                    .where(sql`${id} in (${query})`)) as Row[]
              )
            )
            const ids = unique(pages.flatMap((rows) => rows.map((row) => row.id)))
            found = inArray(id, asValues(id, ids) as SQL)
          }
        } else {
          found = fitted(and(clause, listed[0], isFirst))
        }
        const fields = joins.length ? nativeFields(table, name, select, joins) : selection(table, name, select)
        let query = database.select(fields).from(table).where(found)
        if (sortBy.length) {
          query = query.orderBy(...sortBy.map((key) => order(key, getColumn(table, name, key.column))))
        }
        const most = limitFor(limit, offset)
        if (most !== undefined) {
          query = query.limit(most)
        }
        if (offset !== undefined) {
          query = query.offset(offset)
        }
        const rows = (await query) as Row[]
        return joins.length ? rows.map((row) => unpack(row, joins)) : rows
      },
      async count({ table: name, where }) {
        const table = getTable(name)
        const row = await readOne(
          database
            .select({ count: count() })
            .from(table)
            .where(fitted(whereClause(table, name, where)))
        )
        return Number(row?.count ?? 0)
      },
      async countGroups({ table: name, where, groupBy, min }) {
        const table = getTable(name)
        const columns = groupBy.map((key) => getColumn(table, name, key))
        // Grouped columns are selected under positional keys, so a column named "count" can't collide.
        const fields = Object.fromEntries(columns.map((column, index) => [`group${index}`, column]))
        const least = Object.fromEntries(
          (min ?? []).map((key, index) => [`min${index}`, smallest(getColumn(table, name, key))])
        )
        const rows = (await database
          .select({ ...fields, ...least, count: count() })
          .from(table)
          .where(fitted(whereClause(table, name, where)))
          .groupBy(...columns)) as Row[]
        return rows.map((row) => ({
          group: Object.fromEntries(groupBy.map((key, index) => [key, row[`group${index}`]])),
          count: Number(row.count),
          ...(min?.length ? { min: Object.fromEntries(min.map((key, index) => [key, row[`min${index}`]])) } : {})
        }))
      },
      async update(write) {
        if (provider === "mysql") {
          return updateLocked(write.table, write.where, () => write.update)
        }
        return readOne(writeQuery(database, { type: "update", ...write }))
      },
      async updateMany(write) {
        if (provider === "mysql") {
          const table = getTable(write.table)
          return getAffectedRowCount(
            await database
              .update(table)
              .set(write.update)
              .where(mysqlWriteClause(table, write.table, write.where))
          )
        }
        return ((await writeQuery(database, { type: "updateMany", ...write })) as Row[]).length
      },
      async incrementOne(write) {
        if (provider === "mysql") {
          return updateLocked(write.table, write.where, (table) =>
            assignments(table, write.table, write.increment, write.set)
          )
        }
        return readOne(writeQuery(database, { type: "incrementOne", ...write }))
      },
      async consumeOne({ table: name, where }) {
        const table = getTable(name)
        const clause = whereClause(table, name, where)
        if (provider !== "mysql") {
          return readOne(
            database
              .delete(table)
              .where(fitted(firstRow(database, table, name, clause)))
              .returning()
          )
        }
        const run = async (tx: Database) => {
          const row = await readOne(tx.select().from(table).where(clause).for("update").limit(1))
          if (!row) {
            return null
          }
          const result = await tx.delete(table).where(and(eq(getColumn(table, name, "id"), row.id), clause))
          return getAffectedRowCount(result) ? row : null
        }
        return inTransaction ? run(database) : transaction(run)
      },
      async deleteMany(write) {
        if (provider === "mysql") {
          const table = getTable(write.table)
          return getAffectedRowCount(
            await database.delete(table).where(mysqlWriteClause(table, write.table, write.where))
          )
        }
        return ((await writeQuery(database, { type: "deleteMany", ...write })) as Row[]).length
      },
      async batch(writes) {
        // MySQL has no RETURNING, so its writes run one by one in a transaction, each locking its row.
        if (provider === "mysql") {
          const run = async (tx: AdapterDriver) => {
            const results: WriteResult[] = []
            for (const write of writes) {
              results.push(await runWrite(tx, write))
            }
            return results
          }
          return inTransaction ? run(driver) : transaction((tx) => run(createDriver(tx, true)))
        }
        const groups = groupWrites(writes)
        const counts: number[] = []
        const results = await runAtomic((database) =>
          groups.flatMap((group) => {
            const queries = queriesOf(database, group)
            counts.push(queries.length)
            return queries
          })
        )
        let next = 0
        return groups.flatMap((group, index): WriteResult[] => {
          const own = results.slice(next, next + counts[index]!)
          next += own.length
          if ("updates" in group) {
            // Ids are text here, also when the database keeps numbers.
            const changed = new Set((own[0] as Row[]).map(({ id }) => String(id)))
            return group.updates.map(({ ids }) => ids.filter((id) => changed.has(id)).length)
          }
          const { write } = group
          return [
            write.type === "createMany"
              ? (own as Row[][]).reduce((made, rows) => made + rows.length, 0)
              : readWrite(write, own[0])
          ]
        })
      },
      async batchWith({ queries, writes }) {
        if (!queries.every(isWrite)) {
          throw new TypeError(
            "`batch` takes Drizzle's inserts, updates and deletes for this database, without `await`. One of its items is something else."
          )
        }
        if (queries.length + writes.length === 0) {
          throw new TypeError("`batch` needs at least one write.")
        }
        // A write that decides stays apart from those after it, which can be joined into one statement.
        const deciding = queries.length > 0 ? 0 : 1
        const [own, others] = [writes.slice(0, deciding), writes.slice(deciding)]
        const allQueries = (): Query[] => [
          ...queries,
          ...[own, others].flatMap(groupWrites).flatMap((group) => queriesOf(database, group))
        ]
        if (hasBatch()) {
          const [first, ...rest] = allQueries()
          const { queries: guarded, complaint } = unlessUnchanged(database, first!)
          try {
            await database.batch!([...guarded, ...rest])
            return true
          } catch (error) {
            if (mentions(error, complaint)) {
              return false
            }
            throw error
          }
        }
        let isUnchanged = false
        try {
          if (database.resultKind === "sync") {
            const [first, ...rest] = allQueries()
            const counted = queries.length > 0 ? first!.returning(changedRow) : first!
            database.transaction!(() => {
              isUnchanged = (runNow(counted) as unknown[]).length === 0
              if (isUnchanged) {
                throw new Error("The first write changed no row, so the transaction is undone.")
              }
              rest.forEach(runNow)
            })
            return true
          }
          await transaction(async (tx) => {
            const inside = createDriver(tx, true)
            const [first, ...rest] = queries
            const changed = first ? await countChanged(tx, first) : (await inside.batch(own))[0]
            isUnchanged = changed === 0 || changed === null
            if (isUnchanged) {
              throw new Error("The first write changed no row, so the transaction is undone.")
            }
            for (const query of rest) {
              await (provider === "sqlite" ? tx.run!(query) : tx.execute!(query))
            }
            if (others.length > 0) {
              await inside.batch(others)
            }
          })
          return true
        } catch (error) {
          if (isUnchanged) {
            return false
          }
          throw error
        }
      },
      withTransaction(tx) {
        if (!isOpenTransaction(tx)) {
          throw new TypeError("`tx` has to be the transaction that Drizzle hands to `db.transaction`.")
        }
        if (tx.resultKind === "sync") {
          throw new Error(
            "This SQLite driver can't keep a transaction open while an event is saved. Pass your writes as `batch` instead."
          )
        }
        return createDriver(tx, true)
      }
    }
    return driver
  }

  const driver = createDriver(root, false)
  // A transaction of the app's own is over when the database ends it, with whatever else the app did in it.
  const isTransaction = isOpenTransaction(root)

  return createAdapterFactory(
    {
      id: "drizzle",
      options: { ...config },
      verifySchema: (schema) =>
        verifySqlSchema(
          schema,
          config.provider,
          async (text, keys) => {
            const query = sql.raw(text)
            const response = await (provider === "sqlite" ? root.all!(query) : root.execute!(query))
            const result = Array.isArray(response) ? response : (response as { rows: unknown[] }).rows
            if (provider === "mysql" && Array.isArray(result[0])) {
              return result[0]
            }
            return result.map((value) =>
              Array.isArray(value) ? Object.fromEntries(keys.map((key, i) => [key, value[i]])) : value
            )
          },
          config.schemaName,
          (table, column) => {
            const t = resolveTable(table)
            if (!is(t, Table)) {
              return toSnakeCase(column ?? table)
            }
            return column ? (getTableColumns(t)[column]?.name ?? toSnakeCase(column)) : getTableName(t)
          }
        ),
      getLimits: () => ({
        queriesPerRequest: queriesPerRequest ?? (nameOfClass(db) === "D1Database" ? mostD1Queries : undefined)
      }),
      // Each Drizzle column decides how JSON and lists are stored, in toDriver and fromDriver below.
      supportsJSON: true,
      supportsArrays: true,
      generateId: config.generateId ?? (() => crypto.randomUUID()),
      toDriver: (value, { table, column, field }) => {
        const drizzleColumn = getTableColumns(getTable(table))[column]
        if (field.type === "date") {
          return toDriverDate(value, drizzleColumn, provider)
        }
        return isJsonField(field.type) ? toDriverJson(value, drizzleColumn) : value
      },
      fromDriver: (value, { table, column, field }) => {
        if (
          field.type === "date" &&
          (typeof value === "string" || typeof value === "number" || value instanceof Date)
        ) {
          return fromDriverDate(value)
        }
        return isJsonField(field.type) ? fromDriverJson(value, getTableColumns(getTable(table))[column]) : value
      }
    },
    withoutValuesInErrors(
      isTransaction
        ? driver
        : {
            ...driver,
            create: untilSaved(driver.create),
            createMany: untilSaved(driver.createMany),
            update: untilSaved(driver.update),
            updateMany: untilSaved(driver.updateMany),
            incrementOne: untilSaved(driver.incrementOne),
            consumeOne: untilSaved(driver.consumeOne),
            deleteMany: untilSaved(driver.deleteMany),
            batch: untilSaved(driver.batch),
            batchWith: untilSaved(driver.batchWith)
          }
    )
  )
}
