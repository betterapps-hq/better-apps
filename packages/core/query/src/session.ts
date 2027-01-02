import { QueryCache, QueryClient, notifyManager, type QueryKey } from "@tanstack/query-core"
import { refusalStatus } from "better-apps/client"

type Session = {
  features: Map<string, AbortController>
  cache: QueryClient
  resetters: Map<string, Set<() => void>>
}
const sessions = new WeakMap<object, Session>()
export type Denial = { action: string; status: 401 | 403 | 404 }
export type Permission = (refusal: Denial) => string

/** Discard the refused answer and other reads guarded by the same permission. A failed refresh normally retains data. */
function protectedCache() {
  const cache: QueryCache = new QueryCache({
    onError(error, failed) {
      if (failed.state.isInvalidated) {
        failed.setState({ isInvalidated: false })
      }
      const status = refusalStatus(error)
      if (!status) {
        return
      }
      const [feature, action] = failed.queryKey
      const denied = { action: String(action), status }
      const permission = failed.meta?.permission
      const key = typeof permission === "function" ? permission(denied) : undefined
      notifyManager.batch(() => {
        for (const entry of cache.findAll({ queryKey: [feature] })) {
          if (entry !== failed) {
            const related = entry.meta?.permission
            if (key === undefined || typeof related !== "function" || related(denied) !== key) {
              continue
            }
            if (!entry.getObserversCount() && entry.meta?.discardWhenHidden) {
              cache.remove(entry)
              continue
            }
            void entry.cancel({ silent: true })
            const retry = entry.meta?.refetchOnDenial
            if (typeof retry === "function" && retry(denied)) {
              entry.reset()
              if (entry.isActive()) {
                void entry.fetch().catch(() => undefined)
              }
              continue
            }
          }
          entry.setState({
            ...entry.state,
            data: undefined,
            dataUpdatedAt: 0,
            isInvalidated: false,
            error,
            status: "error",
            fetchStatus: "idle"
          })
        }
      })
    }
  })
  return cache
}

export function sessionFor(client: object): Session {
  let session = sessions.get(client)
  if (!session) {
    session = {
      features: new Map(),
      resetters: new Map(),
      cache: new QueryClient({
        queryCache: protectedCache(),
        defaultOptions: {
          queries: { retry: false, staleTime: 30_000, refetchOnWindowFocus: false },
          mutations: { retry: false, gcTime: 0 }
        }
      })
    }
    sessions.set(client, session)
  }
  return session
}

/** Headless calls, loaders and hooks share the owning Better Apps client's cache. */
export function queryClientFor(client: object): QueryClient {
  return sessionFor(client).cache
}

/** Share a workflow with all consumers of one query cache. A new viewer gets a new cache and workflow. */
export function perSession<Client extends object, Args extends unknown[], Value extends object>(
  create: (client: Client, ...args: Args) => Value
) {
  const values = new WeakMap<QueryClient, Value>()
  return (client: Client, ...args: Args): Value => {
    const cache = queryClientFor(client)
    let value = values.get(cache)
    if (!value) {
      value = create(client, ...args)
      values.set(cache, value)
    }
    return value
  }
}

/** Retire a viewer. Mount a fresh client for the next viewer or organization. */
export function resetSession(client: object) {
  const current = sessions.get(client)
  if (!current) {
    return
  }
  const resets = Array.from(current.resetters.values()).flatMap((listeners) => [...listeners])
  for (const controller of current.features.values()) {
    controller.abort()
  }
  current.cache.clear()
  for (const reset of resets) {
    reset()
  }
  sessions.delete(client)
}

/** Cancel even a first fetch. Invalidating alone can reuse the response from before a write. */
export async function refresh(client: object, keys: readonly QueryKey[]) {
  if (keys.length === 0) {
    return
  }
  const cache = sessions.get(client)?.cache
  if (!cache) {
    return
  }
  const matching = new Set(keys.flatMap((queryKey) => cache.getQueryCache().findAll({ queryKey })))
  for (const entry of matching) {
    if (!entry.isActive() && entry.state.fetchStatus === "fetching" && entry.state.data === undefined) {
      // Invalidation only refetches active views. Replace an imperative first read synchronously so
      // TanStack forwards the waiting caller to the new fetch, including any error it returns.
      matching.delete(entry)
      void entry.cancel({ silent: true, revert: true })
      void entry.fetch().catch(() => undefined)
    }
  }
  if (!matching.size) {
    return
  }
  const filters = { predicate: (entry: Parameters<typeof matching.has>[0]) => matching.has(entry) }
  await cache.cancelQueries(filters)
  await cache.invalidateQueries(filters)
}

/** A feature workflow can clear its own views without retiring other features. */
export function featureSignal(client: object, feature: string): AbortSignal {
  const { features } = sessionFor(client)
  let controller = features.get(feature)
  if (!controller) {
    controller = new AbortController()
    features.set(feature, controller)
  }
  return controller.signal
}

/** Tie a workflow's transient state and queued writes to the same lifetime as the feature's reads. */
export function onFeatureReset(client: object, feature: string, reset: () => void) {
  const { resetters } = sessionFor(client)
  const listeners = resetters.get(feature) ?? new Set<() => void>()
  listeners.add(reset)
  resetters.set(feature, listeners)
  return () => {
    listeners.delete(reset)
  }
}

export function forget(client: object, feature: string) {
  const session = sessions.get(client)
  if (!session) {
    return
  }
  const resets = Array.from(session.resetters.get(feature) ?? [])
  const controller = session.features.get(feature)
  session.features.delete(feature)
  controller?.abort()
  void session.cache.cancelQueries({ queryKey: [feature] })
  void session.cache.resetQueries({ queryKey: [feature] })
  for (const reset of resets) {
    reset()
  }
}
