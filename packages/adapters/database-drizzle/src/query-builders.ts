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

const given = sql.identifier("given_values")

/**
 * Binds each value in a SQLite query once when it has more than one statement takes. A query with several alternatives
 * has the same conditions in each of them.
 */
export function bindOnce(dialect: Dialect, query: SQL): SQL {
  const names = new Map<unknown, string>()
  let bound = 0
  const naming = Object.create(dialect, {
    escapeParam: {
      value: (_index: number, value: unknown) => {
        bound += 1
        const name = names.get(value) ?? `value${names.size}`
        names.set(value, name)
        return `(select "${name}" from "given_values")`
      }
    }
  }) as Dialect
  const text = naming.sqlToQuery(query).sql
  if (bound <= maxSqliteParameters) {
    return query
  }
  const values = [...names].map(([value, name]) => sql`${value} as ${sql.identifier(name)}`)
  return sql`with ${given} as (select ${sql.join(values, sql`, `)}) ${sql.raw(text)}`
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
