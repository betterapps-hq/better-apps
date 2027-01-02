import { replaceEqualDeep, type Query, type InfiniteData, type QueryKey } from "@tanstack/query-core"
import { BetterAppsClientError } from "better-apps/client"
import type { QueryOperation } from "./operations"
import type { PageOperation } from "./pages"
import { featureSignal, queryClientFor } from "./session"

export type Snapshot<T> = { subscribe: (notify: () => void) => () => void; getSnapshot: () => T }

/** Read-only projection for workflows that combine server answers with local actions in progress. */
export function project<T>(client: object, feature: string, select: (entries: Query[]) => T) {
  const cache = queryClientFor(client).getQueryCache()
  const listeners = new Set<() => void>()
  let current: T | undefined
  let dirty = true
  const notify = () => {
    dirty = true
    for (const listener of listeners) {
      listener()
    }
  }
  cache.subscribe(({ query, type }) => {
    if (query.queryKey[0] === feature && (type === "added" || type === "updated" || type === "removed")) {
      notify()
    }
  })
  const snapshot: Snapshot<T> = {
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    getSnapshot() {
      if (dirty || current === undefined) {
        const next = select(cache.findAll({ queryKey: [feature] }))
        current = current === undefined ? next : replaceEqualDeep(current, next)
        dirty = false
      }
      return current
    }
  }
  // Listeners run synchronously and can reset the viewer. Keep the write tied to whoever began it.
  function publishPreview() {
    const signal = featureSignal(client, feature)
    notify()
    if (signal.aborted) {
      throw new BetterAppsClientError("ABORTED", "The request was cancelled.", { status: 0 })
    }
    return signal
  }
  return { snapshot, notify, publishPreview }
}

export function reload<I, D>(client: object, operation: QueryOperation<I, D>, input: I): Promise<D>
export function reload<I, D>(
  client: object,
  operation: PageOperation<I, D>,
  input: I
): Promise<InfiniteData<D, string | null>>
export async function reload<I, D>(client: object, operation: QueryOperation<I, D> | PageOperation<I, D>, input: I) {
  const cache = queryClientFor(client)
  const options = operation.options(client, input)
  const signal = featureSignal(client, String(options.queryKey[0]))
  try {
    if ("initialPageParam" in options) {
      return await cache.infiniteQuery({ ...options, staleTime: 0 })
    }
    return await cache.query({ ...options, staleTime: 0 })
  } catch (error) {
    if (signal.aborted) {
      throw new BetterAppsClientError("ABORTED", "The request was cancelled.", { status: 0 })
    }
    throw error
  }
}

export function replaceData<Data>(client: object, key: QueryKey, value: Data) {
  const cache = queryClientFor(client)
  void cache.cancelQueries({ queryKey: key, exact: true })
  cache.setQueryData(key, value)
}
