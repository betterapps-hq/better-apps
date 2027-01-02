import {
  queryClientFor,
  onFeatureReset,
  featureSignal,
  type FeatureRepository,
  type Endpoints,
  type CommandOperation,
  type QueryOperation,
  type MutationOperation,
  type PageOperation,
  type Args,
  type InfiniteData
} from "@better-apps/query"
import {
  useQuery,
  useInfiniteQuery,
  useMutation,
  useMutationState,
  type UseQueryResult,
  type UseInfiniteQueryResult,
  type UseMutationResult
} from "@tanstack/react-query"
import { useSyncExternalStore, useCallback } from "react"
import { useBetterApps } from "./index"

export type SubscriptionOptions = { enabled?: boolean; refetchInterval?: number | false; staleTime?: number }
type ReadArgs<I> = [...Args<I>, options?: SubscriptionOptions]
type Hook<T> =
  T extends CommandOperation<infer I, infer D>
    ? () => (...args: Args<I>) => Promise<D>
    : T extends QueryOperation<infer I, infer D>
      ? (...args: ReadArgs<I>) => UseQueryResult<D>
      : T extends PageOperation<infer I, infer D>
        ? (...args: ReadArgs<I>) => UseInfiniteQueryResult<InfiniteData<D, string | null>>
        : T extends MutationOperation<infer I, infer D>
          ? (scope?: string) => UseMutationResult<D, Error, I>
          : never
/** Hook arguments and results follow the feature's typed operations. */
export type RepositoryHooks<T extends Endpoints> = { [K in keyof T & string as `use${Capitalize<K>}`]: Hook<T[K]> }
export type Repository<T extends Endpoints> = FeatureRepository<T> & RepositoryHooks<T>

function bindQuery(definition: QueryOperation<never, unknown>) {
  function useBoundQuery(input: never, options?: SubscriptionOptions) {
    const client = useBetterApps()
    return useQuery(
      {
        ...definition.options(client, input),
        refetchInterval: (query) => definition.refetchInterval?.(query.state.data) ?? false,
        ...options
      },
      queryClientFor(client)
    )
  }
  return useBoundQuery
}
function bindPages(definition: PageOperation<never, unknown>) {
  function useBoundPages(input: never, options?: SubscriptionOptions) {
    const client = useBetterApps()
    return useInfiniteQuery(
      {
        ...definition.options(client, input),
        refetchInterval: (query) => definition.refetchInterval?.(query.state.data) ?? false,
        ...options
      },
      queryClientFor(client)
    )
  }
  return useBoundPages
}
function bindCommand(definition: CommandOperation<never, unknown>) {
  function useBoundCommand() {
    const client = useBetterApps()
    return (input: never) => definition.run(client, input)
  }
  return useBoundCommand
}
function bindMutation(feature: string, definition: MutationOperation<never, unknown>) {
  function useBoundMutation(scope?: string) {
    const client = useBetterApps()
    const options = definition.options(client)
    const mutationKey = scope === undefined ? options.mutationKey : [...options.mutationKey, scope]
    const mutation = useMutation({ ...options, mutationKey }, queryClientFor(client))
    const { reset } = mutation
    // MutationObserver notifies React asynchronously. Also retire the old write signal before the next event.
    const subscribe = useCallback(
      (notify: () => void) =>
        onFeatureReset(client, feature, () => {
          reset()
          notify()
        }),
      [client, reset]
    )
    const current = () => featureSignal(client, feature)
    useSyncExternalStore(subscribe, current, current)
    return mutation
  }
  return useBoundMutation
}

/** Bind once at module scope. Each hook reads the client from its own provider. */
export function createHooks<T extends Endpoints>(source: FeatureRepository<T>): Repository<T>
export function createHooks<T extends Endpoints, V extends object>(
  source: FeatureRepository<T>,
  views: V
): Repository<T> & { views: V }
export function createHooks(source: FeatureRepository<Endpoints>, views?: object): object {
  const repository: Record<string, unknown> = views ? { ...source, views } : { ...source }
  for (const [name, definition] of Object.entries(source.endpoints)) {
    const key = "use" + name.charAt(0).toUpperCase() + name.slice(1)
    if (Object.hasOwn(repository, key)) {
      throw new Error(`Duplicate hook ${key}`)
    }
    switch (definition.kind) {
      case "query":
        repository[key] = bindQuery(definition)
        break
      case "pages":
        repository[key] = bindPages(definition)
        break
      case "mutation":
        repository[key] = bindMutation(source.feature, definition)
        break
      case "command":
        repository[key] = bindCommand(definition)
        break
    }
  }
  return repository
}

/** Pending changes from both imperative calls and mounted mutation hooks. */
export function usePendingWrites(feature: string) {
  return useMutationState({
    filters: { mutationKey: [feature], status: "pending" },
    select: ({ options, state }) => ({ action: options.mutationKey?.[1], input: state.variables })
  })
}
