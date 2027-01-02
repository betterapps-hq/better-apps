import { BetterAppsClientError, createStore, type Store } from "./client-state.js"
import { readQuery } from "./pagination.js"
import { parseQueryKey, queryKey } from "./query-key.js"

/** A feature's input, response or row with fields known to the feature. */
export type QueryData = Record<string, unknown>

/** A read stays ready during refresh. Access refusals clear the previous answer. */
export type QueryRead<Data = unknown> = {
  state: "loading" | "ready" | "error"
  data: Data | null
  error: Error | null
  isLoading: boolean
  isStale: boolean
}

/** Observable state shared by the views of one feature. */
export type QueryState = {
  /** Answers indexed by queryKey. */
  reads: Readonly<Record<string, QueryRead>>
  /** Record ids with pending changes. Several writes can affect the same record. */
  pending: readonly string[]
  /** Changes on reset, even if the next person opens the same list. */
  person: number
}

/** The feature supplies its transport and identifies the rows of a paged response. */
export type QueryOptions<Name extends string> = {
  read(name: Name, input: QueryData, signal: AbortSignal): Promise<QueryData>
  /** Reads with the same key lose their cached answers together. The refusal is the same for every key compared. */
  accessKey?(name: Name, input: QueryData, refusal: { name: Name; status: 401 | 403 | 404 }): string
  /** Which list to append to, or undefined for a single response. */
  page?(name: Name, input: QueryData): { rows: string; all?: boolean; idOf?: (row: QueryData) => unknown } | undefined
  /** A local error before a read, or a more specific error when a related read was refused. */
  errorFor?(input: QueryData, relatedStatus?: 401 | 403 | 404): Error | undefined
}

/** Coordinates reads and writes for one feature without depending on a UI framework. */
export type QueryStore<Name extends string, Result> = {
  store: Store<QueryState>
  find(name: Name, input: object): QueryRead | undefined
  load(name: Name, input: object): Promise<void>
  loadMore(name: Name, input: object): Promise<void>
  show(name: Name, input: object): () => void
  /** Poll visible reads without restarting requests in progress. */
  refresh(): void
  /** Discard obsolete responses and reload visible reads after a change. */
  invalidate(change?: (data: QueryData) => QueryData): void
  /** Share the in-flight change for a key and track every affected id. */
  write(key: string, ids: readonly string[], send: (signal: AbortSignal) => Promise<Result>): Promise<Result>
  reset(): void
}

const missing: QueryRead = { state: "loading", data: null, error: null, isLoading: false, isStale: true }

/** Identifies an access refusal by HTTP status or app error code, including a proxy response with no body. */
export function refusalStatus(error: unknown): 401 | 403 | 404 | undefined {
  if (!(error instanceof BetterAppsClientError)) {
    return undefined
  }
  if (error.status === 401 || error.code === "UNAUTHENTICATED") {
    return 401
  }
  if (error.status === 403 || error.code === "FORBIDDEN") {
    return 403
  }
  return error.status === 404 || error.code === "NOT_FOUND" ? 404 : undefined
}

/** Manage the requests and visible lists of one feature on one client. */
export function createQueryStore<Name extends string, Result>(options: QueryOptions<Name>): QueryStore<Name, Result> {
  const store = createStore<QueryState>({ reads: {}, pending: [], person: 0 })
  let session = new AbortController()
  const inFlightReads = new Map<string, { call: Promise<void>; isMore: boolean }>()
  const subscriberCounts = new Map<string, number>()
  const inFlightWrites = new Map<string, Promise<Result>>()

  const readAt = (key: string) => store.getSnapshot().reads[key]
  const updateRead = (key: string, change: Partial<QueryRead>) =>
    store.setState((state) => ({
      ...state,
      reads: { ...state.reads, [key]: { ...(state.reads[key] ?? missing), ...change } }
    }))

  function clearDeniedReads(key: string, name: Name, input: QueryData, error: Error, status: 401 | 403 | 404) {
    const failed: QueryRead = { ...missing, state: "error", isStale: false, error }
    const { accessKey } = options
    if (!accessKey) {
      updateRead(key, failed)
      return
    }

    // Publish one snapshot so a view can't fall back to a related answer after the refusal.
    const refusal = { name, status }
    const denied = accessKey(name, input, refusal)
    const reads = { ...store.getSnapshot().reads }
    for (const other of Object.keys(reads)) {
      const { name: otherName, input: otherInput } = parseQueryKey<Name>(other)
      if (other === key || accessKey(otherName, otherInput, refusal) !== denied) {
        continue
      }
      // Ignore late responses so they can't restore data after access was denied.
      inFlightReads.delete(other)
      if (subscriberCounts.has(other)) {
        reads[other] = { ...failed, error: options.errorFor?.(otherInput, status) ?? error }
      } else {
        delete reads[other]
      }
    }
    reads[key] = failed
    store.setState((state) => ({ ...state, reads }))
  }

  /** Register the request before publishing its loading state. Subscribers may immediately ask for the same read. */
  function startRead(key: string, held: QueryData | null, isMore = false): { read: QueryRead; call: Promise<void> } {
    const { name, input } = parseQueryKey<Name>(key)
    const localError = options.errorFor?.(input)
    if (localError) {
      return {
        read: { ...missing, state: "error", error: localError, isStale: false },
        call: Promise.resolve()
      }
    }
    const call = readQuery(options, name, input, held, isMore, session.signal).then(
      (data) => settle({ state: "ready", data }),
      (cause: unknown) => settle({ state: "error", error: cause instanceof Error ? cause : new Error(String(cause)) })
    )
    function settle(change: Partial<QueryRead>) {
      if (inFlightReads.get(key)?.call !== call) {
        return
      }
      inFlightReads.delete(key)
      const { error } = change
      const status = error && refusalStatus(error)
      if (error && status) {
        clearDeniedReads(key, name, input, error, status)
        return
      }
      updateRead(key, { ...change, isLoading: false })
    }
    inFlightReads.set(key, { call, isMore })
    return {
      read: { state: held ? "ready" : "loading", data: held, error: null, isLoading: true, isStale: false },
      call
    }
  }

  function loadKey(key: string, isMore = false) {
    const { read, call } = startRead(key, (readAt(key)?.data ?? null) as QueryData | null, isMore)
    updateRead(key, read)
    return call
  }

  function ensureLoaded(key: string) {
    const read = readAt(key)
    if (!inFlightReads.has(key) && (!read || read.isStale)) {
      void loadKey(key)
    }
  }

  function invalidate(change?: (data: QueryData) => QueryData) {
    inFlightReads.clear()
    // Publish the change and every visible refresh together, including records we already know are gone.
    const reads: Record<string, QueryRead> = {}
    for (const [key, read] of Object.entries(store.getSnapshot().reads)) {
      const previous = read.data as QueryData | null
      const data = change && previous ? change(previous) : previous
      reads[key] = subscriberCounts.has(key)
        ? startRead(key, data).read
        : { ...read, data, isLoading: false, isStale: true }
    }
    store.setState((state) => ({ ...state, reads }))
  }

  async function sendWrite(send: (signal: AbortSignal) => Promise<Result>, signal: AbortSignal) {
    try {
      return await send(signal)
    } catch (error) {
      if (!signal.aborted && !(error instanceof BetterAppsClientError && error.code === "INVALID_INPUT")) {
        invalidate()
      }
      throw error
    }
  }

  return {
    store,
    find: (name, input) => readAt(queryKey(name, input)),
    async load(name, input) {
      const key = queryKey(name, input)
      const { signal } = session
      do {
        await (inFlightReads.get(key)?.call ?? loadKey(key))
      } while (!signal.aborted && readAt(key)?.state === "loading" && !inFlightReads.has(key))
    },
    async loadMore(name, input) {
      const key = queryKey(name, input)
      const { signal } = session
      // A refresh can change the cursor. Calls waiting for it share the next page.
      let pending = inFlightReads.get(key)
      while (pending) {
        if (pending.isMore) {
          return pending.call
        }
        await pending.call
        if (signal.aborted || readAt(key)?.state === "error") {
          return
        }
        pending = inFlightReads.get(key)
      }
      if ((readAt(key)?.data as QueryData | null | undefined)?.cursor) {
        await loadKey(key, true)
      }
    },
    show(name, input) {
      const key = queryKey(name, input)
      subscriberCounts.set(key, (subscriberCounts.get(key) ?? 0) + 1)
      ensureLoaded(key)
      return () => {
        const left = (subscriberCounts.get(key) ?? 1) - 1
        if (left > 0) {
          subscriberCounts.set(key, left)
          return
        }
        subscriberCounts.delete(key)
        // A view mounted in the same update takes over the existing answer.
        queueMicrotask(() => {
          if (!subscriberCounts.has(key) && readAt(key)) {
            updateRead(key, { isStale: true })
          }
        })
      }
    },
    write(key, ids, send) {
      const pending = inFlightWrites.get(key)
      if (pending) {
        return pending
      }
      const { signal } = session
      const call = sendWrite(send, signal).finally(() => {
        // An old request must never release the next person's identical write.
        if (!signal.aborted) {
          inFlightWrites.delete(key)
          store.setState((state) => {
            const left = [...state.pending]
            for (const id of ids) {
              left.splice(left.indexOf(id), 1)
            }
            return { ...state, pending: left }
          })
        }
      })
      // Subscribers can issue the same write as soon as they see its pending ids.
      inFlightWrites.set(key, call)
      store.setState((state) => ({ ...state, pending: [...state.pending, ...ids] }))
      return call
    },
    refresh() {
      for (const key of subscriberCounts.keys()) {
        if (!inFlightReads.has(key)) {
          void loadKey(key)
        }
      }
    },
    invalidate,
    reset() {
      session.abort()
      session = new AbortController()
      inFlightReads.clear()
      inFlightWrites.clear()
      store.setState(({ person }) => ({ reads: {}, pending: [], person: person + 1 }))
      Array.from(subscriberCounts.keys()).forEach(ensureLoaded)
    }
  }
}
