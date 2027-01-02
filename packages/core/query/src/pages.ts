import { InfiniteQueryObserver } from "@tanstack/query-core"
import type { InfiniteData, QueryKey } from "@tanstack/query-core"
import type { Args, ReadOptions } from "./operations"
import { queryClientFor, type Permission } from "./session"

/** Put a continuous list back into the pages TanStack will refetch, preserving each cursor when the window matches. */
export function updatePages<
  Field extends string,
  Page extends Record<Field, readonly unknown[]> & { cursor: string | null }
>(
  previous: InfiniteData<Page, string | null> | undefined,
  list: Page,
  field: Field
): InfiniteData<Page, string | null> {
  const rows = list[field]
  if (!rows.length || !previous?.pages.length || previous.pages.at(-1)?.cursor !== list.cursor) {
    return { pages: [list], pageParams: [null] }
  }
  // New rows enter at the front. Keep the trailing pages intact so their cursors still point at the same rows.
  const firstSize = previous.pages.slice(1).reduce((size, page) => size - page[field].length, rows.length)
  if (firstSize <= 0) {
    return { pages: [list], pageParams: [null] }
  }
  let offset = 0
  const pages = previous.pages.map((page, index) => {
    const start = offset
    offset += index === 0 ? firstSize : page[field].length
    return { ...list, cursor: page.cursor, [field]: rows.slice(start, offset) }
  })
  return { ...previous, pages }
}

export type PageOperation<Input, Data> = {
  kind: "pages"
  /** The array to join when a screen displays the loaded pages as one list. */
  rows?: string
  action: string
  refetchInterval?(data: InfiniteData<Data, string | null> | undefined): number | false
  key: (input: Input, client?: object) => QueryKey
  options: (
    client: object,
    input: Input
  ) => {
    queryKey: QueryKey
    queryFn: (context: { signal: AbortSignal; pageParam: string | null }) => Promise<Data>
    meta: { permission?: Permission }
    initialPageParam: string | null
    getNextPageParam(last: Data): string | null
  }
  more: (client: object, ...args: Args<Input>) => Promise<void>
  run: (client: object, ...args: Args<Input>) => Promise<InfiniteData<Data, string | null>>
}

export interface PageOptions<Input, Data> extends Omit<ReadOptions<Input, Data>, "read"> {
  read: (client: object, input: Input, signal: AbortSignal, cursor: string | null) => Promise<Data>
  cursor?: (last: Data) => string | null
}

function nextCursor(page: unknown) {
  if (page && typeof page === "object" && "cursor" in page && typeof page.cursor === "string") {
    return page.cursor
  }
  return null
}

export function pages<Input, Data>(
  feature: string,
  action: string,
  definition: PageOptions<Input, Data>
): PageOperation<Input, Data> {
  const key = (input: Input, client?: object) => [
    feature,
    action,
    definition.key ? definition.key(input, client) : input
  ]
  const options: PageOperation<Input, Data>["options"] = (client, input) => {
    const access = definition.access
    return {
      queryKey: key(input, client),
      queryFn: ({ signal, pageParam }) => definition.read(client, input, signal, pageParam),
      meta: access ? { permission: ({ action, status }) => access(input, status, action) } : {},
      initialPageParam: null,
      getNextPageParam: definition.cursor ?? nextCursor
    }
  }
  return {
    kind: "pages",
    action,
    key,
    options,
    async more(client, ...[input]) {
      const cache = queryClientFor(client)
      const config = options(client, input as Input)
      const entry = cache.getQueryCache().find({ queryKey: config.queryKey })
      if (!entry) {
        return
      }
      // A refresh can replace the cursor. Never append to the old page or to a new session.
      if (entry.state.fetchStatus !== "idle") {
        if (entry.state.fetchMeta?.fetchMore) {
          return entry.promise?.then(() => undefined)
        }
        await entry.promise
      }
      if (!entry.state.data || cache.getQueryCache().get(entry.queryHash) !== entry) {
        return
      }
      const observer = new InfiniteQueryObserver(cache, config)
      if (observer.getCurrentResult().hasNextPage) {
        await observer.fetchNextPage({ cancelRefetch: false, throwOnError: true })
      }
    },
    run: (client, ...[input]) => queryClientFor(client).infiniteQuery(options(client, input as Input))
  }
}
