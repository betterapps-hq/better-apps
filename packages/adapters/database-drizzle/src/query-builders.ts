// Forked from Better Auth's drizzle-adapter/src/query-builders.ts. Pattern operators now escape `%`, `_` and `\` in the
// value, so `contains`, `starts_with` and `ends_with` match it literally.
import { and, or, sql, type Column, type SQL } from "drizzle-orm"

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

/** Cloudflare D1 takes at most 5 queries in a UNION. */
const maxSqliteUnion = 5

/** How many conditions are written one after the other. */
const maxInRow = 8

type Conditions = readonly (SQL | undefined)[]

/**
 * Joins conditions, many of them in halves, and halves of those. SQLite nests a list once for each condition in it, and
 * Cloudflare D1 takes at most 100 levels in a statement.
 */
function inHalves(join: typeof and, conditions: Conditions): SQL | undefined {
  if (conditions.length <= maxInRow) {
    return join(...conditions)
  }
  const half = Math.ceil(conditions.length / 2)
  return join(inHalves(join, conditions.slice(0, half)), inHalves(join, conditions.slice(half)))
}

/** Matches when every condition does, however many there are. */
export const everyOf = (conditions: Conditions): SQL | undefined => inHalves(and, conditions)

/** Matches when at least one condition does, however many there are. */
export const someOf = (conditions: Conditions): SQL | undefined => inHalves(or, conditions)

/**
 * A number with a fraction as it's written in a SQLite query: a whole number, halved as often as it takes. Older
 * versions read the digits of some fractions a tiny bit off, and then they aren't equal any more.
 */
function fractionOf(value: number): string {
  let [whole, halvings] = [value, 0]
  while (!Number.isInteger(whole)) {
    whole *= 2
    halvings += 1
  }
  // It takes whole numbers of up to 64 bits.
  const steps = Array.from(
    { length: Math.ceil(halvings / 62) },
    (_, index) => 2n ** BigInt(Math.min(62, halvings - index * 62))
  )
  return `(${whole} * 1.0${steps.map((step) => ` / ${step}`).join("")})`
}

/**
 * A value as it's written in a SQLite query, or `null` for one that can only be bound. In text, only a quote means
 * something, and two of them are one.
 */
function literalOf(value: unknown): string | null {
  if (typeof value === "string" && !value.includes("\0")) {
    return `'${value.replaceAll("'", "''")}'`
  }
  if (Number.isSafeInteger(value)) {
    return String(value)
  }
  return typeof value === "number" && Number.isFinite(value) && !Number.isInteger(value) ? fractionOf(value) : null
}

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
 * Writes the shortest values into a SQLite query when it has more than one statement takes, which leaves as many as it
 * does. The rest of the statement has some `others`, such as a limit and an offset. A query with several alternatives has
 * the same conditions in each of them. Says whether it `fits` after that.
 */
export function withinSqlite(dialect: Dialect, query: SQL, others = 2): { query: SQL; fits: boolean } {
  const { texts, values } = textOf(dialect, query)
  const tooMany = Math.max(values.length + others - maxSqliteParameters, 0)
  const literals = values
    .flatMap((value, index): [number, string][] => {
      const literal = tooMany > 0 ? literalOf(value) : null
      return literal === null ? [] : [[index, literal]]
    })
    .sort(([, one], [, other]) => one.length - other.length)
    .slice(0, tooMany)
  const literalAt = new Map(literals)
  const { length } = new TextEncoder().encode([...texts, ...literalAt.values()].join("?"))
  return {
    query: joined(
      texts,
      values.map((value, index) => {
        const literal = literalAt.get(index)
        return literal === undefined ? sql`${value}` : sql.raw(literal)
      })
    ),
    fits: length <= maxSqliteText && literals.length === tooMany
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

/** The values of a case-insensitive list. When they come from a query, that gives them in lower case. */
const lowered = (values: readonly string[] | SQL): SQL =>
  Array.isArray(values)
    ? sql`(${sql.join(
        values.map((value) => sql`LOWER(${value})`),
        sql`, `
      )})`
    : sql`${values}`

/** Case-insensitive IN for strings. */
export function insensitiveInArray(column: Column, values: readonly string[] | SQL): SQL {
  return Array.isArray(values) && values.length === 0 ? sql`false` : sql`LOWER(${column}) IN ${lowered(values)}`
}

/** Case-insensitive NOT IN for strings. */
export function insensitiveNotInArray(column: Column, values: readonly string[] | SQL): SQL {
  return Array.isArray(values) && values.length === 0 ? sql`true` : sql`LOWER(${column}) NOT IN ${lowered(values)}`
}

/** Case-insensitive equality for strings. */
export function insensitiveEq(column: Column, value: string): SQL {
  return sql`LOWER(${column}) = LOWER(${value})`
}

/** Case-insensitive inequality for strings. */
export function insensitiveNe(column: Column, value: string): SQL {
  return sql`LOWER(${column}) <> LOWER(${value})`
}
