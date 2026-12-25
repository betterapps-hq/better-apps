// Forked from Better Auth's drizzle-adapter/src/query-builders.ts. Pattern operators now escape `%`, `_` and `\` in the
// value, so `contains`, `starts_with` and `ends_with` match it literally.
import { sql, type Column, type SQL } from "drizzle-orm"

export type Provider = "pg" | "mysql" | "sqlite"

/** A longer list of values is one parameter in SQLite, since a statement can hold the same list several times. */
export const maxSqliteListed = 4

/** Cloudflare D1 binds at most 100 parameters in a statement. */
export const maxSqliteParameters = 100

/** The part of a Drizzle database that writes a query's text. */
export interface Dialect {
  sqlToQuery(query: SQL): { sql: string; params: unknown[] }
  escapeParam(index: number, value: unknown): string
}

/** How long a statement can be on D1, with room for the query around the one that's measured. */
const maxSqliteText = 95_000

/** How many values it can have, with room for the limit and the offset of the query around it. */
const maxSqliteValues = maxSqliteParameters - 2

/** Cloudflare D1 takes at most 5 queries in a UNION. */
const maxSqliteUnion = 5

/**
 * Whether a value can be written into a query as it is. In SQLite, only a quote ends such text, so plain ASCII without
 * one is always just text.
 */
const isPlain = (value: unknown): value is string | number =>
  Number.isSafeInteger(value) || (typeof value === "string" && /^[ -&(-~]{0,64}$/.test(value))

const literalOf = (value: string | number) => (typeof value === "string" ? `'${value}'` : String(value))

/** The text of a query, split where each of its values goes. */
function textOf(dialect: Dialect, query: SQL): { texts: string[]; values: unknown[] } {
  const values: unknown[] = []
  // No text of a query has this character.
  const mark = "\0"
  const marking = Object.create(dialect, {
    escapeParam: { value: (_index: number, value: unknown) => (values.push(value), mark) }
  }) as Dialect
  return { texts: marking.sqlToQuery(query).sql.split(mark), values }
}

const joined = (texts: readonly string[], values: readonly SQL[]): SQL =>
  sql.join(texts.flatMap((text, index) => [sql.raw(text), ...(values[index] ? [values[index]] : [])]))

/** Writes a query's text, so that it can be a part of several others without the work of writing it for each. */
export function written(dialect: Dialect, query: SQL): SQL {
  const { texts, values } = textOf(dialect, query)
  return joined(
    texts,
    values.map((value) => sql`${value}`)
  )
}

/**
 * Writes numbers and simple text into a SQLite query when it has more values than one statement takes. A query with
 * several alternatives has the same conditions in each of them. Says whether it `fits` in a statement after that.
 */
export function withinSqlite(dialect: Dialect, query: SQL): { query: SQL; fits: boolean } {
  const { texts, values } = textOf(dialect, query)
  const isLong = values.length > maxSqliteValues
  const literals = values.map((value) => (isLong && isPlain(value) ? literalOf(value) : null))
  const length = [...texts, ...literals].reduce((sum, text) => sum + (text?.length ?? 1), 0)
  const bound = literals.filter((literal) => literal === null).length
  return {
    query: joined(
      texts,
      literals.map((literal, index) => (literal === null ? sql`${values[index]}` : sql.raw(literal)))
    ),
    fits: length <= maxSqliteText && bound <= maxSqliteValues
  }
}

/** A UNION of queries, in groups of groups when there are more than one can have. */
export function unionOf(queries: readonly SQL[]): SQL {
  if (queries.length <= maxSqliteUnion) {
    return sql.join([...queries], sql` union `)
  }
  const size = Math.ceil(queries.length / maxSqliteUnion)
  const groups = Array.from({ length: Math.ceil(queries.length / size) }, (_, index) =>
    queries.slice(index * size, (index + 1) * size)
  )
  return unionOf(
    groups.map((group, index) => sql`select * from (${unionOf(group)}) as ${sql.identifier(`group${index}`)}`)
  )
}

/** Escapes LIKE wildcards so a value matches literally. */
export function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (character) => `\\${character}`)
}

/**
 * LIKE with an explicit backslash escape character. SQLite has no default LIKE escape, so the ESCAPE clause is always
 * supplied. Insensitive matching uses ILIKE on PostgreSQL and LOWER() elsewhere.
 */
export function escapedLike(
  column: Column,
  pattern: string,
  provider: Provider,
  mode: "sensitive" | "insensitive" = "sensitive"
): SQL {
  const escape = "\\"
  if (mode === "insensitive") {
    return provider === "pg"
      ? sql`${column} ILIKE ${pattern} ESCAPE ${escape}`
      : sql`LOWER(${column}) LIKE LOWER(${pattern}) ESCAPE ${escape}`
  }
  return sql`${column} LIKE ${pattern} ESCAPE ${escape}`
}

/**
 * Finds text in a SQLite column without LIKE, whose pattern can only be 50 bytes long on Cloudflare D1. It also ignores
 * the case of ASCII letters, even where it should count.
 */
export function sqliteTextMatch(
  column: Column,
  text: string,
  position: "contains" | "starts_with" | "ends_with",
  mode: "sensitive" | "insensitive"
): SQL {
  const inside = mode === "insensitive" ? sql`LOWER(${column})` : sql`${column}`
  const wanted = mode === "insensitive" ? sql`LOWER(${text})` : sql`${text}`
  switch (position) {
    case "contains":
      return sql`INSTR(${inside}, ${wanted}) > 0`
    case "starts_with":
      return sql`SUBSTR(${inside}, 1, LENGTH(${text})) = ${wanted}`
    case "ends_with":
      return sql`LENGTH(${column}) >= LENGTH(${text}) AND SUBSTR(${inside}, LENGTH(${column}) - LENGTH(${text}) + 1) = ${wanted}`
  }
}

/** Compares a value at the top of a JSON column with some others, by type as well: `1` is neither `"1"` nor `true`. */
export function jsonValueIn(
  column: Column,
  path: string,
  values: readonly (string | number | boolean)[],
  provider: Provider
): SQL {
  if (values.length === 0) {
    return sql`false`
  }
  if (provider === "sqlite") {
    return sqliteJsonValueIn(column, `$."${path}"`, values)
  }
  const texts = values.map((value) => JSON.stringify(value))
  if (provider === "mysql") {
    // MySQL's IN doesn't compare JSON values.
    const found = sql`JSON_EXTRACT(${column}, ${`$."${path}"`})`
    const equal = texts.map((text) => sql`${found} = CAST(${text} AS JSON)`)
    return sql`(${sql.join(equal, sql` OR `)})`
  }
  const wanted = texts.map((text) => sql`${text}::jsonb`)
  return sql`(${column}::jsonb -> ${path}::text) IN (${sql.join(wanted, sql`, `)})`
}

/**
 * SQLite reads `true` as 1, and keeps a value as it was written, such as `1.0`. So a value is compared once it's read,
 * with others of its own type.
 */
function sqliteJsonValueIn(column: Column, path: string, values: readonly (string | number | boolean)[]): SQL {
  const type = sql`JSON_TYPE(${column}, ${path})`
  // Cloudflare D1 takes 100 parameters in a statement, so a long list is one JSON text.
  const list = (some: readonly unknown[]) =>
    some.length > maxSqliteListed
      ? sql`SELECT value FROM JSON_EACH(${JSON.stringify(some)})`
      : sql.join(
          some.map((value) => sql`${value}`),
          sql`, `
        )
  const isOneOf = (types: SQL, some: readonly unknown[]) =>
    some.length === 0 ? [] : [sql`(${type} IN (${types}) AND (${column} ->> ${path}) IN (${list(some)}))`]
  const named = values.filter((value) => typeof value === "boolean").map(String)
  const found = [
    ...isOneOf(
      sql`'text'`,
      values.filter((value) => typeof value === "string")
    ),
    ...isOneOf(
      sql`'integer', 'real'`,
      values.filter((value) => typeof value === "number")
    ),
    ...(named.length === 0 ? [] : [sql`${type} IN (${list(named)})`])
  ]
  return sql`(${sql.join(found, sql` OR `)})`
}

/** Case-insensitive IN for strings. */
export function insensitiveInArray(column: Column, values: readonly string[]): SQL {
  if (values.length === 0) {
    return sql`false`
  }
  return sql`LOWER(${column}) IN (${sql.join(
    values.map((value) => sql`LOWER(${value})`),
    sql`, `
  )})`
}

/** Case-insensitive NOT IN for strings. */
export function insensitiveNotInArray(column: Column, values: readonly string[]): SQL {
  if (values.length === 0) {
    return sql`true`
  }
  return sql`LOWER(${column}) NOT IN (${sql.join(
    values.map((value) => sql`LOWER(${value})`),
    sql`, `
  )})`
}

/** Case-insensitive equality for strings. */
export function insensitiveEq(column: Column, value: string): SQL {
  return sql`LOWER(${column}) = LOWER(${value})`
}

/** Case-insensitive inequality for strings. */
export function insensitiveNe(column: Column, value: string): SQL {
  return sql`LOWER(${column}) <> LOWER(${value})`
}
