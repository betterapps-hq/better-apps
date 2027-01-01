import { largestPage, pageSize } from "./page-size.js"
import type { QueryData, QueryOptions } from "./query-store.js"

/** A refresh can fetch several visible pages in one request. Keep the caller's limit for a normal page. */
function pageInput(input: QueryData, cursor: unknown, remaining: number, size: number) {
  const limit = remaining > size ? { limit: Math.min(largestPage, remaining) } : {}
  return { ...input, ...limit, ...(cursor ? { cursor } : {}) }
}

/** A refresh replaces the list. An append follows overlapping pages until at least one new row arrives. */
export async function readQuery<Name extends string>(
  options: QueryOptions<Name>,
  name: Name,
  input: QueryData,
  held: QueryData | null,
  isMore: boolean,
  signal: AbortSignal
) {
  const page = options.page?.(name, input)
  if (!page) {
    return options.read(name, input, signal)
  }

  const { rows, idOf = (row: QueryData) => row.id } = page
  const previous = (held?.[rows] ?? []) as QueryData[]
  const size = typeof input.limit === "number" ? input.limit : pageSize
  const target = isMore ? previous.length + 1 : Math.max(previous.length, size)
  const wanted = page.all ? Infinity : target
  const found = isMore ? [...previous] : []
  const seen = new Set(found.map(idOf))
  let cursor = isMore ? held?.cursor : undefined
  let first = isMore ? held : null
  do {
    const request = pageInput(input, cursor, wanted - found.length, size)
    const answer = await options.read(name, request, signal)
    first ??= answer
    for (const row of answer[rows] as QueryData[]) {
      const id = idOf(row)
      if (!seen.has(id)) {
        seen.add(id)
        found.push(row)
      }
    }
    cursor = answer.cursor
  } while (cursor && found.length < wanted && !signal.aborted)
  return { ...first, cursor, [rows]: found }
}
