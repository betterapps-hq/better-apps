// Pages of links, newest or most opened first: the cursors between them, and reading one with several queries.
import type { DatabaseAdapter, Where } from "better-apps"
import { ShortLinksError } from "./errors.js"
import type { LinkSort } from "./options.js"
import { linkModel, type LinkRow } from "./schema.js"

/** The values of an order's sort keys that a page starts after. */
type Position = Partial<Pick<LinkRow, "clicks" | "createdAt" | "id">>

/** The sort keys of each order, the first ones first. */
const sortKeys: Record<LinkSort, readonly ("clicks" | "createdAt" | "id")[]> = {
  createdAt: ["createdAt", "id"],
  clicks: ["clicks", "createdAt", "id"]
}

/** The largest click count a cursor carries: the most a 32-bit integer column, as `clicks` is in most schemas, holds. */
const maxClicks = 2_147_483_647

/** How many ids one `in` list holds, under D1's limit of 100 bound parameters. */
const idsPerQuery = 90

/** A cursor after a row: its values of the order's sort keys. */
export function encodeCursor(row: LinkRow, sort: LinkSort): string {
  const values = sortKeys[sort].map((key) => (key === "createdAt" ? row.createdAt.toISOString() : row[key]))
  return btoa(JSON.stringify(values)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

export function decodeCursor(cursor: string, sort: LinkSort): Position {
  try {
    const values = JSON.parse(atob(cursor.replace(/-/g, "+").replace(/_/g, "/"))) as unknown[]
    const keys = sortKeys[sort]
    const [clicks, time, id] = keys.length === 3 ? values : [0, ...values]
    const createdAt = new Date(String(time))
    const year = createdAt.getUTCFullYear()
    // Values every database takes, so a tampered cursor fails here rather than in the query: clicks within a 32-bit
    // integer column, a date within years 1 to 9999, and an id of printable characters.
    if (
      Array.isArray(values) &&
      values.length === keys.length &&
      Number.isInteger(clicks) &&
      (clicks as number) >= 0 &&
      (clicks as number) <= maxClicks &&
      typeof time === "string" &&
      year >= 1 &&
      year <= 9999 &&
      typeof id === "string" &&
      /^[!-~]{1,255}$/.test(id)
    ) {
      return keys.length === 3 ? { clicks: clicks as number, createdAt, id } : { createdAt, id }
    }
  } catch {
    // Reported below.
  }
  throw new ShortLinksError("INVALID_INPUT", "That page cursor isn't valid.")
}

/** Links a page holds, and whether more follow them. */
interface Page {
  rows: LinkRow[]
  more: boolean
}

/**
 * Reads a page of the links that match any of `parts`, in the order one query for them all would give. Each part is a
 * query of its own, since a database asked for them together with `OR` can't follow an index for each. A link in
 * several parts comes back once.
 */
export async function readPage(
  db: DatabaseAdapter,
  parts: readonly (readonly Where[])[],
  { sort, after, limit }: { sort: LinkSort; after: Position | undefined; limit: number }
): Promise<Page> {
  const sortBy = sortKeys[sort].map((field) => ({ field, direction: "desc" as const }))
  const found = await Promise.all(
    parts.map((where) => db.findMany<LinkRow>({ model: linkModel, where, sortBy, after, limit: limit + 1 }))
  )
  if (found.length === 1) {
    const rows = found.flat()
    return { rows: rows.slice(0, limit), more: rows.length > limit }
  }
  const byKeys = (a: LinkRow, b: LinkRow): number =>
    (sort === "clicks" ? b.clicks - a.clicks : 0) || b.createdAt.getTime() - a.createdAt.getTime()
  const rows = [...new Map(found.flat().map((row) => [row.id, row])).values()].sort(byKeys)
  // Links that tie go by id, which the database compares its own way: in Danish, say, `aa` comes after `z`. The next
  // page starts after an id by that comparison, so the database orders these too, or a link could be skipped.
  const tied = rows.filter((row, index) =>
    [rows[index - 1], rows[index + 1]].some((other) => other !== undefined && byKeys(row, other) === 0)
  )
  if (tied.length > idsPerQuery) {
    // Too many ids for one query, so the page is read in halves, each with fewer.
    const half = Math.ceil(limit / 2)
    const first = await readPage(db, parts, { sort, after, limit: half })
    const last = first.rows.at(-1)
    if (!first.more || !last) {
      return first
    }
    const second = await readPage(db, parts, { sort, after: last, limit: limit - half })
    return { rows: [...first.rows, ...second.rows], more: second.more }
  }
  const places = tied.length === 0 ? new Map<string, number>() : await placesOf(db, tied)
  // A link that ties but has no place was removed since it was read.
  const kept = rows.filter((row) => !tied.includes(row) || places.has(row.id))
  const place = (row: LinkRow): number => places.get(row.id) ?? 0
  kept.sort((a, b) => byKeys(a, b) || place(a) - place(b))
  return { rows: kept.slice(0, limit), more: rows.length > limit }
}

/** Where each link comes among the others by id, the last id first, as the database orders them. */
async function placesOf(db: DatabaseAdapter, rows: readonly LinkRow[]): Promise<Map<string, number>> {
  const ordered = await db.findMany<Pick<LinkRow, "id">>({
    model: linkModel,
    where: [{ field: "id", operator: "in", value: rows.map((row) => row.id) }],
    sortBy: { field: "id", direction: "desc" },
    select: ["id"]
  })
  return new Map(ordered.map(({ id }, index) => [id, index]))
}
