import type { BetterAppsOptions } from "./options.js"
import type { DatabaseSchema, FieldValue } from "./schema.js"
import { getFeatureTables } from "./tables.js"

/** A comparison in a `where` list. Every operator but `in` and `not_in` takes a single value. */
export type WhereOperator =
  | "eq"
  | "ne"
  | "lt"
  | "lte"
  | "gt"
  | "gte"
  | "in"
  | "not_in"
  | "contains"
  | "starts_with"
  | "ends_with"

/** A condition on a field of the row. */
export interface FieldWhere {
  field: string
  path?: undefined
  matches?: undefined
  value: FieldValue | readonly FieldValue[]
  operator?: WhereOperator | undefined
  connector?: "AND" | "OR" | undefined
  /** Compares strings without regard to case. The default is `sensitive`. */
  mode?: "sensitive" | "insensitive" | undefined
  anyOf?: undefined
}

/** A value inside a `json` field that a condition can compare. */
export type JsonScalar = string | number | boolean

/**
 * A condition on a value inside a `json` field, such as `{ field: "data", path: "level", value: "beginner" }`. Values
 * keep their types, so `1` doesn't match `"1"` or `true`. A row without the value doesn't match.
 */
export interface JsonWhere {
  /** The `json` field. */
  field: string
  /** The value's key, at the top of the JSON. */
  path: string
  matches?: undefined
  value: JsonScalar | readonly JsonScalar[]
  operator?: "eq" | "in" | undefined
  connector?: "AND" | "OR" | undefined
  anyOf?: undefined
}

/**
 * A condition on another row that a reference joins to this one. `{ field: "projectId", matches: […] }` matches tasks
 * whose project does. With `from`, it's a row that points here: `{ from: "work.task", field: "projectId", matches: […] }`
 * matches projects with at least one such task.
 */
export interface RelatedWhere {
  /** The field with the `references`, on this row, or on the `from` model's. */
  field: string
  /** The model whose rows point to this one, such as `comments.comment`. */
  from?: string | undefined
  /**
   * Whether very many of the other rows can match, such as everything a busy room was ever used for. They aren't found
   * first then. Each row that the other conditions find is checked for one instead, so those have to find few. With
   * `false` they're few, such as the projects that were cancelled this week, and found first. Left out, the adapter goes
   * by whether an index finds them.
   */
  isMany?: boolean | undefined
  path?: undefined
  /** What the other row has to match. */
  matches: readonly Where[]
  connector?: "AND" | "OR" | undefined
  anyOf?: undefined
}

/**
 * Lists of conditions, of which at least one has to match, such as tasks that are open, or that Ada closed today. Each
 * works like a `where` of its own. An empty list matches every row, and no lists match none.
 */
export interface AnyOfWhere {
  anyOf: readonly (readonly Where[])[]
  field?: undefined
  path?: undefined
  matches?: undefined
  connector?: "AND" | "OR" | undefined
}

/**
 * One condition. Conditions joined with `AND`, the default, must all match. Those joined with `OR` match when any of
 * them does, and a list with both needs both groups to match.
 */
export type Where = FieldWhere | JsonWhere | RelatedWhere | AnyOfWhere

/** One key of a sort order. */
export interface SortBy {
  field: string
  direction: "asc" | "desc"
}

/** A row as features read and write it, keyed by logical field name. */
export type Row = Record<string, unknown>

/** The number of rows that share one combination of the grouped fields. */
export interface CountGroup {
  group: Row
  count: number
  /** The smallest value of each field `countGroups` was asked for in `min`, such as when the group's first row was made. */
  min?: Row | undefined
}

/** A write that runs inside a batch. */
export type WriteOperation =
  | { type: "create"; model: string; data: Row }
  /** Creates rows with as few statements as the database allows, such as many rows a page of a bulk job writes. */
  | { type: "createMany"; model: string; data: readonly Row[] }
  | { type: "update"; model: string; where: readonly Where[]; update: Row }
  | { type: "updateMany"; model: string; where: readonly Where[]; update: Row }
  | {
      type: "incrementOne"
      model: string
      where: readonly Where[]
      increment: Record<string, number>
      set?: Row | undefined
    }
  | { type: "deleteMany"; model: string; where: readonly Where[] }

/**
 * What each write in a batch returns, in order: the created row, the updated row or `null` when nothing matched, or the
 * number of rows `createMany` made and `updateMany` and `deleteMany` changed.
 */
export type WriteResult = Row | null | number

/** What a database takes. A limit that's left out is one it doesn't have. */
export interface DatabaseLimits {
  /**
   * The most queries that one request can make, or one `app.deliverEvents()`, as Cloudflare D1 has. A batch counts as
   * one. Delivery and scheduled work stop well before that, and leave the rest for the next run.
   */
  queriesPerRequest?: number | undefined
}

/** Reads and writes feature tables. Every method takes a table's model, such as `comments.thread`, and its field names. */
export interface DatabaseAdapter {
  /** The adapter's name, such as `drizzle`. */
  id: string
  /** The adapter's configuration, which schema generators read. */
  options: Record<string, unknown>
  /** The tables it reads and writes, by their models. */
  schema: DatabaseSchema
  /** What the database takes. It's read for each request, since some are only there once one has started. */
  readonly limits?: DatabaseLimits | undefined
  /** Creates a row. An `id` in `data` is kept, so callers can make retries safe; otherwise one is generated. */
  create<T extends Row = Row>(input: { model: string; data: Row }): Promise<T>
  /** Creates rows in one atomic write. */
  createMany<T extends Row = Row>(input: { model: string; data: readonly Row[] }): Promise<T[]>
  findOne<T extends Row = Row>(input: {
    model: string
    where: readonly Where[]
    select?: readonly string[] | undefined
  }): Promise<T | null>
  /**
   * Lists rows. `sortBy` may name several keys. `after` holds the sort keys' values from the last row of the previous
   * page and returns the rows that follow it in that order, so rows that tie on the first key are never skipped or
   * repeated. Every sort key must be non-null for `after` to work.
   *
   * `matchAny` is for rows that can match in several ways, such as what someone made or what's shared with them. A row
   * matches `where` and at least one of these lists. Each list is looked up by itself, so it can use its own index, and
   * a row that several of them find is returned once.
   *
   * `distinct` names a field, and keeps the first row for each of its values, in the order of `sortBy`, such as the
   * newest comment of each thread. That's the first of all the rows that match, so a value never comes back on a later
   * page. Rows without a value are all kept.
   */
  findMany<T extends Row = Row>(input: {
    model: string
    where?: readonly Where[] | undefined
    matchAny?: readonly (readonly Where[])[] | undefined
    distinct?: string | undefined
    sortBy?: SortBy | readonly SortBy[] | undefined
    after?: Row | undefined
    limit?: number | undefined
    offset?: number | undefined
    select?: readonly string[] | undefined
  }): Promise<T[]>
  count(input: { model: string; where?: readonly Where[] | undefined }): Promise<number>
  /** Counts rows per combination of `groupBy` values, in one query, with the smallest value of each `min` field. */
  countGroups(input: {
    model: string
    where?: readonly Where[] | undefined
    groupBy: readonly [string, ...string[]]
    min?: readonly string[] | undefined
  }): Promise<CountGroup[]>
  /** Updates the first row that matches and returns it, or `null` when none does. */
  update<T extends Row = Row>(input: { model: string; where: readonly Where[]; update: Row }): Promise<T | null>
  updateMany(input: { model: string; where: readonly Where[]; update: Row }): Promise<number>
  /**
   * Adds to numeric fields of one matching row, and sets other fields, in one statement. `where` both selects and guards
   * the row, so it returns `null` when a concurrent change makes the row stop matching.
   */
  incrementOne<T extends Row = Row>(input: {
    model: string
    where: readonly Where[]
    increment: Record<string, number>
    set?: Row | undefined
  }): Promise<T | null>
  deleteMany(input: { model: string; where: readonly Where[] }): Promise<number>
  /** Runs writes in order as one atomic unit: all of them apply, or none do. */
  batch(operations: readonly WriteOperation[]): Promise<WriteResult[]>
  /**
   * Runs the app's own writes, then others, as one atomic unit, and the first of them all decides: when it changes no
   * row, nothing is saved and it returns `false`. `queries` are the ORM's inserts, updates and deletes, not yet awaited.
   * With anything else in the list, none of them runs. A feature leaves `queries` empty, so its own first write decides,
   * such as one that closes something only while it's open.
   */
  batchWith(input: { queries: readonly unknown[]; operations: readonly WriteOperation[] }): Promise<boolean>
  /** The adapter inside a transaction of the app's own, as the ORM hands it over, so what it writes is undone with it. */
  withTransaction(tx: object): DatabaseAdapter
}

/** Creates a database adapter for the tables the enabled features declare. */
export type DatabaseAdapterFactory = (options: { schema: DatabaseSchema }) => DatabaseAdapter

/** Creates the runtime adapter features use to read and write their tables, whatever the ORM. */
export function createDatabaseAdapter({ database, features }: BetterAppsOptions): DatabaseAdapter {
  return database({ schema: getFeatureTables(features) })
}
