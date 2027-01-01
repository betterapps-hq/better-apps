import { BetterAppsClientError, createStore, type Store } from "./client-state.js"
import { largestPage, pageSize } from "./page-size.js"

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

/** Keys ignore the order of top-level filters and omit undefined values. */
export function queryKey(name: string, input: object): string {
  const fields = Object.entries(input).filter(([, value]) => value !== undefined)
  return JSON.stringify([name, Object.fromEntries(fields.sort(([a], [b]) => (a < b ? -1 : 1)))])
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
  let calls = new AbortController()
  const latest = new Map<string, { call: Promise<void>; isMore: boolean }>()
  const shown = new Map<string, number>()
  const writes = new Map<string, Promise<Result>>()

  const readAt = (key: string) => store.getSnapshot().reads[key]
  const put = (key: string, change: Partial<QueryRead>) =>
    store.setState((state) => ({
      ...state,
      reads: { ...state.reads, [key]: { ...(state.reads[key] ?? missing), ...change } }
    }))

  async function read(name: Name, input: QueryData, held: QueryData | null, isMore: boolean, signal: AbortSignal) {
    const page = options.page?.(name, input)
    if (!page) {
      return options.read(name, input, signal)
    }

    const { rows, idOf = (row: QueryData) => row.id } = page
    const before = (held?.[rows] ?? []) as QueryData[]
    const found = isMore ? [...before] : []
    const seen = new Set(found.map(idOf))
    const size = typeof input.limit === "number" ? input.limit : pageSize
    // Refresh as many rows as were visible. A next page that overlaps the last one must still advance.
    const target = isMore ? before.length + 1 : Math.max(before.length, size)
    const wanted = page.all ? Infinity : target
    let cursor = isMore ? held?.cursor : undefined
    let first = isMore ? held : null
    do {
      const left = wanted - found.length
      const limit = left > size ? { limit: Math.min(largestPage, left) } : {}
      const answer = await options.read(name, { ...input, ...limit, ...(cursor ? { cursor } : {}) }, signal)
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

  function refuse(key: string, name: Name, input: QueryData, error: Error, status: 401 | 403 | 404) {
    const failed: QueryRead = { ...missing, state: "error", isStale: false, error }
    const { accessKey } = options
    if (!accessKey) {
      put(key, failed)
      return
    }

    // Publish one snapshot so a view can't fall back to a related answer after the refusal.
    const refusal = { name, status }
    const denied = accessKey(name, input, refusal)
    const reads = { ...store.getSnapshot().reads }
    for (const other of Object.keys(reads)) {
      const [otherName, otherInput] = JSON.parse(other) as [Name, QueryData]
      if (other === key || accessKey(otherName, otherInput, refusal) !== denied) {
        continue
      }
      // A request that started before the refusal must not put the old data back.
      latest.delete(other)
      if (shown.has(other)) {
        reads[other] = { ...failed, error: options.errorFor?.(otherInput, status) ?? error }
      } else {
        delete reads[other]
      }
    }
    reads[key] = failed
    store.setState((state) => ({ ...state, reads }))
  }

  async function loadKey(key: string, isMore = false) {
    const [name, input] = JSON.parse(key) as [Name, QueryData]
    const localError = options.errorFor?.(input)
    if (localError) {
      put(key, { ...missing, state: "error", error: localError, isStale: false })
      return
    }
    const held = (readAt(key)?.data ?? null) as QueryData | null
    const call = read(name, input, held, isMore, calls.signal).then(
      (data) => settle({ state: "ready", data }),
      (cause: unknown) => settle({ state: "error", error: cause instanceof Error ? cause : new Error(String(cause)) })
    )
    function settle(change: Partial<QueryRead>) {
      if (latest.get(key)?.call !== call) {
        return
      }
      latest.delete(key)
      const { error } = change
      const status = error && refusalStatus(error)
      if (error && status) {
        refuse(key, name, input, error, status)
        return
      }
      put(key, { ...change, isLoading: false })
    }
    latest.set(key, { call, isMore })
    put(key, { state: held ? "ready" : "loading", error: null, isLoading: true, isStale: false })
    await call
  }

  function ensure(key: string) {
    const read = readAt(key)
    if (!latest.has(key) && (!read || read.isStale)) {
      void loadKey(key)
    }
  }

  function invalidate(change?: (data: QueryData) => QueryData) {
    latest.clear()
    store.setState((state) => ({
      ...state,
      reads: Object.fromEntries(
        Object.entries(state.reads).map(([key, read]) => [
          key,
          {
            ...read,
            data: change && read.data ? change(read.data as QueryData) : read.data,
            isLoading: false,
            isStale: true
          }
        ])
      )
    }))
    Array.from(shown.keys()).forEach(ensure)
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
      const { signal } = calls
      do {
        await (latest.get(key)?.call ?? loadKey(key))
      } while (!signal.aborted && readAt(key)?.state === "loading" && !latest.has(key))
    },
    async loadMore(name, input) {
      const key = queryKey(name, input)
      const { signal } = calls
      // A refresh can change the cursor. Calls waiting for it share the next page.
      let pending = latest.get(key)
      while (pending) {
        if (pending.isMore) {
          return pending.call
        }
        await pending.call
        if (signal.aborted || readAt(key)?.state === "error") {
          return
        }
        pending = latest.get(key)
      }
      if ((readAt(key)?.data as QueryData | null | undefined)?.cursor) {
        await loadKey(key, true)
      }
    },
    show(name, input) {
      const key = queryKey(name, input)
      shown.set(key, (shown.get(key) ?? 0) + 1)
      ensure(key)
      return () => {
        const left = (shown.get(key) ?? 1) - 1
        if (left > 0) {
          shown.set(key, left)
          return
        }
        shown.delete(key)
        // A view mounted in the same update takes over the existing answer.
        queueMicrotask(() => {
          if (!shown.has(key) && readAt(key)) {
            put(key, { isStale: true })
          }
        })
      }
    },
    write(key, ids, send) {
      const pending = writes.get(key)
      if (pending) {
        return pending
      }
      const { signal } = calls
      const call = sendWrite(send, signal).finally(() => {
        // An old request must never release the next person's identical write.
        if (!signal.aborted) {
          writes.delete(key)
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
      writes.set(key, call)
      store.setState((state) => ({ ...state, pending: [...state.pending, ...ids] }))
      return call
    },
    refresh() {
      for (const key of shown.keys()) {
        if (!latest.has(key)) {
          void loadKey(key)
        }
      }
    },
    invalidate,
    reset() {
      calls.abort()
      calls = new AbortController()
      latest.clear()
      writes.clear()
      store.setState(({ person }) => ({ reads: {}, pending: [], person: person + 1 }))
      Array.from(shown.keys()).forEach(ensure)
    }
  }
}
