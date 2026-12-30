// Reading a page of links with a query for each way that they can be the caller's.
import type { DatabaseAdapter, PageRequest, SortBy, Where } from "better-apps"
import type { LinkSort } from "./options.js"
import { linkModel, type LinkRow } from "./schema.js"

type Asked = Parameters<NonNullable<PageRequest<LinkRow>["read"]>>[0]

/** What each order goes by before the id, newest or most opened first. */
export const sortKeys: Record<LinkSort, readonly SortBy[]> = {
  createdAt: [{ field: "createdAt", direction: "desc" }],
  clicks: [
    { field: "clicks", direction: "desc" },
    { field: "createdAt", direction: "desc" }
  ]
}

/** Compares two links by everything that an order goes by before the id. */
const byKeys = (sortBy: readonly SortBy[]) => (a: LinkRow, b: LinkRow) =>
  sortBy
    .filter(({ field }) => field !== "id")
    .map(({ field }) => Number(b[field as keyof LinkRow]) - Number(a[field as keyof LinkRow]))
    .find((difference) => difference !== 0) ?? 0

/**
 * Reads links that match any of `parts`, in the order one query for them all would give. Each part is a query of its
 * own, since a database asked for them together with `OR` can't follow an index for each. A link in several parts comes
 * back once.
 */
export async function readParts(
  db: DatabaseAdapter,
  parts: readonly (readonly Where[])[],
  page: Asked
): Promise<LinkRow[]> {
  const found = await Promise.all(
    parts.map(async (where) => db.findMany<LinkRow>({ model: linkModel, where, ...page }))
  )
  if (found.length === 1) {
    return found.flat()
  }
  const compare = byKeys(page.sortBy)
  const rows = [...new Map(found.flat().map((row) => [row.id, row])).values()].sort(compare)
  // Links that tie go by id, which the database compares its own way: in Danish, say, `aa` comes after `z`. The next
  // page starts after an id by that comparison, so the database orders these too, or a link could be skipped.
  const tied = rows.filter((row, index) =>
    [rows[index - 1], rows[index + 1]].some((other) => other !== undefined && compare(row, other) === 0)
  )
  const places = tied.length === 0 ? new Map<string, number>() : await placesOf(db, tied)
  if (places.size < tied.length) {
    // One was removed since it was read, so another may belong on the page.
    return readParts(db, parts, page)
  }
  const place = (row: LinkRow): number => places.get(row.id) ?? 0
  return rows.sort((a, b) => compare(a, b) || place(a) - place(b)).slice(0, page.limit)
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
