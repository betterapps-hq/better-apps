import type { DatabaseAdapter, Row, SortBy } from "@better-apps/core"
import type { FieldAttribute } from "@better-apps/core"
import { BetterAppsError } from "./errors.js"
import { largestPage, pageSize } from "./page-size.js"

/** The most rows that are read at once to fill a page. */
const mostAtOnce = 1000

/** A page of a list. */
export interface Page<Item> {
  items: Item[]
  /** Asks for the next page. `null` on the last one. */
  cursor: string | null
}

type FindMany = Parameters<DatabaseAdapter["findMany"]>[0]

/** Which page of which list to read. The rows are found as `findMany` finds them. */
export interface PageRequest<T extends Row, Item = T> extends Pick<
  FindMany,
  "model" | "where" | "matchAny" | "distinct" | "select"
> {
  /** What the list is sorted by, without fields that can be empty. Rows that are equal in all of it go by their `id`. */
  sortBy: SortBy | readonly SortBy[]
  /** Where the page starts, from the page before it. */
  cursor?: string | undefined
  /** How many items to read: 20 unless it's given, and 100 at most. */
  limit?: number | undefined
  /**
   * Finds the rows in another way than with one query, such as in several lists. They're in the order of `sortBy`, and
   * there are only fewer than `limit` when none are left after them.
   */
  read?: ((page: { sortBy: SortBy[]; after: Row | undefined; limit: number }) => Promise<readonly T[]>) | undefined
  /**
   * What the list has for each of these rows, in the same order, with `null` for one that the caller can't see. Without
   * it, a page has the rows themselves.
   */
  show?: ((rows: readonly T[]) => readonly (Item | null)[] | Promise<readonly (Item | null)[]>) | undefined
}

/** The fields that a cursor holds, with their types as in a feature's schema. */
export type CursorFields = Record<string, Pick<FieldAttribute, "type" | "bigint">>

/** A value for each of a cursor's fields. */
export type CursorPosition<Fields extends CursorFields> = {
  -readonly [Field in keyof Fields]: Fields[Field]["type"] extends "date"
    ? Date
    : Fields[Field]["type"] extends "number"
      ? number
      : Fields[Field]["type"] extends "boolean"
        ? boolean
        : string
}

const refuse = (cause?: unknown): never => {
  const message = "That page cursor isn't valid."
  throw new BetterAppsError("INVALID_INPUT", message, { issues: [{ message, path: ["cursor"] }], cause })
}

/** A short mark of a list, so that a cursor from another one isn't taken for its own. */
function markOf(list: string): string {
  // The largest prime below 2 ** 32, so that it fits in seven characters and every step in a safe integer.
  const prime = 4_294_967_291
  return new TextEncoder()
    .encode(list)
    .reduce((mark, byte) => (mark * 257 + byte) % prime, 7)
    .toString(36)
}

// Every database has dates from the year 1000 to 9999.
const firstMoment = Date.UTC(1000, 0)
const lastMoment = Date.UTC(10_000, 0) - 1
/** The largest number in a column of 32 bits. */
const largestInteger = 2 ** 31 - 1

/**
 * The value of a field from what a cursor has for it, or `undefined` when that's nothing the field can hold. Databases
 * fail on some of it, such as text with a null character, and a caller can put anything in a cursor.
 */
function toValue({ type, bigint }: CursorFields[string], saved: unknown): Date | number | boolean | string | undefined {
  if (type === "date") {
    const isInRange = (saved as number) >= firstMoment && (saved as number) <= lastMoment
    return Number.isInteger(saved) && isInRange ? new Date(saved as number) : undefined
  }
  if (type === "number") {
    const isInRange = bigint ? Number.isSafeInteger(saved) : Math.abs(saved as number) <= largestInteger
    return Number.isInteger(saved) && isInRange ? (saved as number) : undefined
  }
  if (type === "boolean") {
    return typeof saved === "boolean" ? saved : undefined
  }
  // With the `u` flag, this finds only surrogates that aren't in a pair.
  return typeof saved === "string" && !/\0|\p{Surrogate}/u.test(saved) ? saved : undefined
}

/**
 * Makes and reads a list's cursors, for one that `readPage` can't read, such as when its pages cover days instead of
 * items. `list` is what no other list has, so that a cursor from another is refused.
 */
export function pageCursor<const Fields extends CursorFields>(
  list: string,
  fields: Fields
): {
  /** The cursor after this position. */
  encode: (position: CursorPosition<Fields>) => string
  /**
   * The position a cursor is for.
   * @throws INVALID_INPUT It's broken, or from another list.
   */
  decode: (cursor: string) => CursorPosition<Fields>
} {
  const names = Object.keys(fields)
  const mark = markOf(JSON.stringify([list, names]))
  return {
    encode: (position) => {
      const values = names.map((name) => {
        const value: unknown = position[name]
        if (value === null || value === undefined) {
          throw new Error(`A page can't start after a row that has no "${name}".`)
        }
        return value instanceof Date ? value.getTime() : value
      })
      const bytes = new TextEncoder().encode(JSON.stringify([mark, ...values]))
      return btoa(String.fromCharCode(...bytes))
        .replace(/\+/g, "-")
        .replace(/\//g, "_")
        .replace(/=+$/, "")
    },
    decode: (cursor) => {
      let saved: unknown
      try {
        const bytes = Uint8Array.from(atob(cursor.replace(/-/g, "+").replace(/_/g, "/")), (byte) => byte.charCodeAt(0))
        saved = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes))
      } catch (error) {
        return refuse(error)
      }
      if (!Array.isArray(saved) || saved.length !== names.length + 1 || saved[0] !== mark) {
        return refuse()
      }
      const values = names.map((name, index) => toValue(fields[name]!, saved[index + 1]))
      return values.includes(undefined)
        ? refuse()
        : (Object.fromEntries(names.map((name, index) => [name, values[index]])) as CursorPosition<Fields>)
    }
  }
}

/**
 * How many rows to read next, when `read` rows gave only `found` of the `wanted` items. It goes by how many were left
 * out so far, or takes as many as it can when all of them were. Each time takes more than the last, since a long stretch
 * of what's left out would take too many reads.
 */
function toReadNext({ wanted, found, read, times }: Record<"wanted" | "found" | "read" | "times", number>): number {
  const likely = found === 0 ? mostAtOnce : Math.ceil(((wanted - found) * read) / found)
  const grown = 4 ** times
  return Math.min(Math.max(likely, 3 * grown), Math.max(wanted, pageSize) * grown, mostAtOnce)
}

/**
 * Reads a page of a list. `show` says what the caller gets for each row, and this reads on past what it leaves out. So a
 * page is only short when it's the last one, and neither its length nor its cursor says that anything is left out.
 * @throws INVALID_INPUT The cursor is broken, or from another list or order.
 */
export async function readPage<T extends Row, Item = T>(
  db: Pick<DatabaseAdapter, "findMany" | "schema">,
  request: PageRequest<T, Item>
): Promise<Page<Item>> {
  const { model, where, matchAny, distinct, select, cursor, limit = pageSize, read, show } = request
  const keys = [request.sortBy].flat() as SortBy[]
  const sortBy = keys.some(({ field }) => field === "id")
    ? keys
    : [...keys, { field: "id", direction: keys.at(-1)?.direction ?? "asc" }]
  const fields = Object.fromEntries(
    sortBy.map(({ field }) => {
      const attribute = field === "id" ? ({ type: "string" } as const) : db.schema[model]?.fields[field]
      if (!attribute) {
        throw new Error(`The "${model}" model has no "${field}" field to sort a list by.`)
      }
      return [field, attribute]
    })
  )
  const cursors = pageCursor(JSON.stringify([model, sortBy.map(({ direction }) => direction)]), fields)
  const positionOf = (row: T) =>
    Object.fromEntries(sortBy.map(({ field }) => [field, row[field]])) as CursorPosition<CursorFields>
  const columns = select && [...new Set([...select, ...sortBy.map(({ field }) => field)])]
  const find =
    read ??
    (async (page: { sortBy: SortBy[]; after: Row | undefined; limit: number }) =>
      db.findMany<T>({ model, where, matchAny, distinct, select: columns, ...page }))

  const size = Math.min(Math.max(limit, 1), largestPage)
  // One more than the page has, since a next page is only offered when somebody can see something on it.
  const wanted = size + 1
  const found: { row: T; item: Item }[] = []
  let after: Row | undefined = cursor === undefined ? undefined : cursors.decode(cursor)
  let next = wanted
  let isLast = false
  for (let times = 1, count = 0; !isLast && found.length < wanted; times += 1) {
    const rows = await find({ sortBy, after, limit: next })
    const items = show ? await show(rows) : (rows as readonly unknown[] as readonly Item[])
    rows.forEach((row, index) => {
      const item = items[index] ?? null
      if (item !== null) {
        found.push({ row, item })
      }
    })
    const last = rows.at(-1)
    isLast = !last || rows.length < next
    after = last && positionOf(last)
    count += rows.length
    next = toReadNext({ wanted, found: found.length, read: count, times })
  }
  const page = found.slice(0, size)
  const last = page.at(-1)
  return {
    items: page.map(({ item }) => item),
    cursor: found.length > size && last ? cursors.encode(positionOf(last.row)) : null
  }
}
