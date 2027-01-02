import {
  InfiniteQueryObserver,
  QueryObserver,
  notifyManager,
  type InfiniteData,
  type Query,
  type QueryState
} from "@tanstack/query-core"
import {
  BetterAppsClientError,
  createStore,
  largestPage,
  refusalStatus,
  pageSize,
  parseQueryKey,
  queryKey,
  type QueryData,
  type Store
} from "better-apps/client"
import type { QueryOperation } from "./operations"
import type { PageOperation } from "./pages"
import type { Endpoints, RepositoryDefinition } from "./repository"
import { featureSignal, forget, onFeatureReset, queryClientFor } from "./session"

export type ReadView<Data = unknown> = {
  state: "ready" | "loading" | "error"
  data: Data | null
  error: Error | null
  isLoading: boolean
  isStale: boolean
}
export type Activity = { person: number; pending: readonly string[] }
export type ReadSource = {
  activity: Store<Activity>
  subscribe: (notify: () => void) => () => void
  snapshot: (name: string, input: QueryData) => ReadView | undefined
}
type Data = QueryData
type Read = QueryOperation<Data, Data> | PageOperation<Data, Data>
type Loaded = InfiniteData<Data, string | null>
type Identity = (row: Data) => unknown
type LocalError = (input: Data, status?: 401 | 403 | 404) => Error | undefined

function joined(data: Loaded, field: string, idOf: Identity) {
  const rows = data.pages.flatMap((page) => page[field] as Data[])
  const seen = new Set<unknown>()
  const unique = rows.filter((row) => {
    const id = idOf(row)
    if (seen.has(id)) {
      return false
    }
    seen.add(id)
    return true
  })
  return { ...data.pages[0], [field]: unique, cursor: data.pages.at(-1)?.cursor }
}

/** Project repository pages for screens that present one continuous list. Only TanStack owns the answers. */
export function bindReads(
  client: object,
  repository: RepositoryDefinition<Endpoints>,
  { idOf = (row) => row.id, localError }: { idOf?: Identity; localError?: LocalError } = {}
) {
  const { feature, endpoints } = repository
  const cache = queryClientFor(client)
  const queries = cache.getQueryCache()
  const filters = { queryKey: [feature] }
  const reads = new Map<string, Read>()
  for (const endpoint of Object.values(endpoints)) {
    if (endpoint.kind === "query" || endpoint.kind === "pages") {
      reads.set(endpoint.action, endpoint as Read)
    }
  }
  const operation = (name: string) => {
    const op = reads.get(name)
    if (!op) {
      throw new Error("Missing query for " + name)
    }
    return op
  }
  const activity = createStore<Activity>({ pending: [], person: 0 })
  const pending = new Map<string, Promise<unknown>>()
  const views = new WeakMap<QueryState, ReadView>()
  function view(entry: Query): ReadView {
    const state = entry.state
    const held = views.get(state)
    if (held) {
      return held
    }
    const op = reads.get(String(entry.queryKey[1]))
    const field = op?.kind === "pages" ? op.rows : undefined
    const data = field && state.data ? joined(state.data as Loaded, field, idOf) : state.data
    const error = localError?.(entry.queryKey[2] as Data, refusalStatus(state.error)) ?? state.error
    const progress = data ? "ready" : "loading"
    const result: ReadView = {
      state: error ? "error" : progress,
      data: data ?? null,
      error,
      isLoading: state.fetchStatus === "fetching",
      isStale: state.isInvalidated && state.fetchStatus === "idle"
    }
    views.set(state, result)
    return result
  }
  function entryFor(name: string, input: Data) {
    return queries.find({ queryKey: operation(name).key(input, client) })
  }
  function find(name: string, input: Data) {
    const entry = entryFor(name, input)
    return entry ? view(entry) : undefined
  }
  function show(name: string, asked: Data) {
    const input = parseQueryKey(queryKey(name, asked)).input
    const op = operation(name)
    const observer =
      op.kind === "pages"
        ? new InfiniteQueryObserver(cache, op.options(client, input))
        : new QueryObserver(cache, op.options(client, input))
    const stop = observer.subscribe(() => undefined)
    const entry = observer.getCurrentQuery()
    return () => {
      stop()
      queueMicrotask(() => {
        if (!entry.getObserversCount()) {
          entry.invalidate()
        }
      })
    }
  }
  async function load(name: string, input: Data) {
    const op = operation(name)
    const signal = featureSignal(client, feature)
    try {
      if (op.kind === "query") {
        const config = op.options(client, input)
        await cache.query({ ...config, meta: { ...config.meta, discardWhenHidden: true }, staleTime: 0 })
      } else {
        const options = op.options(client, input)
        const config = { ...options, meta: { ...options.meta, discardWhenHidden: true } }
        const field = op.rows
        const current = find(name, input)?.data as Data | undefined
        const count = field ? (current?.[field] as Data[] | undefined)?.length : 0
        const size = typeof input.limit === "number" ? input.limit : pageSize
        if (field && count && count > size) {
          // Refresh the visible rows together, up to the server's maximum page size.
          const limit = Math.min(count, largestPage)
          const expanded = op.options(client, { ...input, limit })
          await cache.infiniteQuery({
            ...config,
            queryFn: expanded.queryFn,
            pages: Math.ceil(count / limit),
            staleTime: 0
          })
        } else {
          await cache.infiniteQuery({ ...config, staleTime: 0 })
        }
      }
    } catch {
      const entry = entryFor(name, input)
      if (!signal.aborted && entry?.state.status === "pending" && entry.state.fetchStatus === "idle") {
        await op.run(client, input).catch(() => undefined)
      }
    }
  }
  async function loadMore(name: string, input: Data) {
    const op = operation(name)
    if (op.kind !== "pages" || !op.rows) {
      return
    }
    const field = op.rows
    const entry = entryFor(name, input)
    const signal = featureSignal(client, feature)
    try {
      if (entry?.state.fetchStatus === "fetching" && entry.state.fetchMeta?.fetchMore) {
        await entry.promise
        return
      }
      if (entry?.state.fetchStatus === "fetching") {
        await entry.promise
      }
      const current = () => find(name, input)?.data as Data | undefined
      const before = (current()?.[field] as Data[] | undefined)?.length
      const seen = new Set<unknown>()
      while (!signal.aborted && current()?.cursor && !seen.has(current()?.cursor)) {
        seen.add(current()?.cursor)
        await op.more(client, input)
        if ((current()?.[field] as Data[] | undefined)?.length !== before) {
          break
        }
      }
    } catch {
      // The observer exposes the failure and retains prior pages only for transient errors.
    }
  }
  function refresh() {
    void cache.refetchQueries(
      { ...filters, type: "active", predicate: (entry) => !localError?.(entry.queryKey[2] as Data) },
      { cancelRefetch: false }
    )
  }
  function invalidate(change?: (data: Data) => Data) {
    notifyManager.batch(() => {
      void cache.cancelQueries(filters)
      for (const entry of queries.findAll(filters)) {
        const error = localError?.(entry.queryKey[2] as Data)
        if (error) {
          entry.setState({ ...entry.state, status: "error", data: undefined, error, fetchStatus: "idle" })
          continue
        }
        const data = entry.state.data as Data | undefined
        if (data && change) {
          const result = Array.isArray(data.pages) ? { ...data, pages: data.pages.map(change) } : change(data)
          cache.setQueryData(entry.queryKey, result)
        }
        entry.invalidate()
        if (entry.isActive()) {
          void entry.fetch().catch(() => undefined)
        }
      }
    })
  }
  function write<Result>(
    key: string,
    ids: readonly string[],
    send: (signal: AbortSignal) => Promise<Result>
  ): Promise<Result> {
    const underway = pending.get(key)
    if (underway) {
      return underway as Promise<Result>
    }
    const signal = featureSignal(client, feature)
    async function run() {
      try {
        return await send(signal)
      } catch (error) {
        if (!signal.aborted && !(error instanceof BetterAppsClientError && error.code === "INVALID_INPUT")) {
          invalidate()
        }
        throw error
      }
    }
    const call = run().finally(() => {
      if (pending.get(key) !== call) {
        return
      }
      pending.delete(key)
      activity.setState((state) => {
        const left = [...state.pending]
        for (const id of ids) {
          left.splice(left.indexOf(id), 1)
        }
        return { ...state, pending: left }
      })
    })
    pending.set(key, call)
    activity.setState((state) => ({ ...state, pending: [...state.pending, ...ids] }))
    return call
  }
  onFeatureReset(client, feature, () => {
    pending.clear()
    activity.setState(({ person }) => ({ person: person + 1, pending: [] }))
  })
  const subscribe = (notify: () => void) =>
    queries.subscribe((event) => {
      if (event.query.queryKey[0] === feature && event.type !== "observerResultsUpdated") {
        notify()
      }
    })
  return {
    activity,
    subscribe,
    snapshot: find,
    entries: () => queries.findAll(filters).map(view),
    find,
    show,
    load,
    loadMore,
    refresh,
    invalidate,
    write,
    reset: () => forget(client, feature)
  }
}
