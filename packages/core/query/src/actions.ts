import type { QueryKey, InfiniteData } from "@tanstack/query-core"
import { queryKey, untilRemoved } from "better-apps/client"
import type { BetterAppsClient, FeatureClient, QueryData } from "better-apps/client"
import {
  command,
  type CommandOperation,
  query,
  mutation,
  type MutationOperation,
  type WriteOptions,
  type QueryOperation
} from "./operations"
import { pages, type PageOperation } from "./pages"
import { type Denial } from "./session"
import { batchSubjects } from "./subjects"

export type Feature = { id: string; actions: object }
type Calls<F extends Feature, App> = BetterAppsClient<App> extends Record<F["id"], infer Api> ? Api : FeatureClient<F>
type ActionName<F extends Feature> = keyof FeatureClient<F> & string
type Method<F extends Feature, App, K extends ActionName<F>> = K extends keyof Calls<F, App> ? Calls<F, App>[K] : never
export type InputOfAction<F extends Feature, App, K extends ActionName<F>> =
  Method<F, App, K> extends (...args: infer Args) => unknown ? Args[0] : never
export type OutputOfAction<F extends Feature, App, K extends ActionName<F>> =
  Method<F, App, K> extends (...args: never[]) => Promise<infer D> ? D : never
export type PageInput<I> = I extends object ? Omit<I, "cursor"> : I
export type QuerySubject<Input> = {
  subjectType: Input extends { subjectType: infer S extends string } ? S : never
  subjectId: string
}
export type SubjectRow<Data, Field extends PropertyKey> =
  Data extends Record<Field, Record<string, infer T>> ? T : never
export type Access = (action: string, input: Record<string, unknown>, denial: Denial) => string

function permissionGroup(name: string, input: object, { status }: Denial) {
  if (status === 401) {
    return "session"
  }
  return status === 404 ? queryKey(name, input) : name
}

/** Adapts public actions only. The app's client supplies the configured subject, emoji and schema types. */
export type ReadSourceOptions = {
  feature: string
  access?: Access
  key?: (input: QueryData, client?: object) => unknown
  read?: (client: object, name: string, input: QueryData, signal: AbortSignal) => Promise<unknown>
}
export function endpointBuilder<F extends Feature, App = unknown>({
  feature,
  access = permissionGroup,
  key,
  read: load
}: ReadSourceOptions) {
  type Name = ActionName<F>
  type Input<K extends Name> = InputOfAction<F, App, K>
  type Output<K extends Name> = OutputOfAction<F, App, K>
  // Cache callbacks run for every app configuration, so they use the feature's base schema.
  type BaseInput<K extends Name> = InputOfAction<F, unknown, K>
  type BaseOutput<K extends Name> = OutputOfAction<F, unknown, K>
  function invoke<K extends Name>(client: object, name: K, input: unknown, signal: AbortSignal) {
    const api = client as BetterAppsClient
    return api.$call(feature, name, input, { signal }) as Promise<Output<K>>
  }
  const permission = (name: string) => (input: unknown, status: Denial["status"], action: string) =>
    access(name, (input ?? {}) as Record<string, unknown>, { status, action })
  function options(name: string) {
    return {
      key: key && ((input: unknown, client?: object) => key(input as QueryData, client)),
      access: permission(name)
    }
  }
  function fetch<K extends Name>(
    client: object,
    name: K,
    input: unknown,
    signal: AbortSignal,
    cursor: string | null = null
  ) {
    const params = cursor === null ? input : Object.assign({}, input, { cursor })
    if (load) {
      return load(client, name, params as QueryData, signal) as Promise<Output<K>>
    }
    return invoke(client, name, params, signal)
  }
  function read<K extends Name>(
    name: K,
    config: { refetchInterval?: (data: BaseOutput<K> | undefined) => number | false } = {}
  ): QueryOperation<Input<K>, Output<K>> {
    const operation = query<Input<K>, Output<K>>(feature, name, {
      read: (c, input, s) => fetch(c, name, input, s),
      ...options(name)
    })
    if (config.refetchInterval) {
      operation.refetchInterval = config.refetchInterval as typeof operation.refetchInterval
    }
    return operation
  }
  function list<K extends Name>(
    name: K,
    {
      onError,
      rows,
      refetchInterval
    }: {
      rows?: string
      onError?: (client: object, input: PageInput<BaseInput<K>>, error: unknown) => void
      refetchInterval?: (data: InfiniteData<BaseOutput<K>, string | null> | undefined) => number | false
    } = {}
  ): PageOperation<PageInput<Input<K>>, Output<K>> {
    const operation = pages<PageInput<Input<K>>, Output<K>>(feature, name, {
      read: async (c, input, s, cursor) => {
        try {
          return await fetch(c, name, input, s, cursor)
        } catch (error) {
          if (!s.aborted) {
            onError?.(c, input as PageInput<BaseInput<K>>, error)
          }
          throw error
        }
      },
      ...options(name)
    })
    if (rows) {
      operation.rows = rows
    }
    if (refetchInterval) {
      operation.refetchInterval = refetchInterval as typeof operation.refetchInterval
    }
    return operation
  }
  type Change<K extends Name> = {
    invalidates: readonly QueryKey[] | ((input: Input<K>, output: Output<K>) => readonly QueryKey[])
    commit?: (client: object, input: BaseInput<K>, output: BaseOutput<K>) => void
  }
  type Removal<K extends Name> = {
    ignoreMissing: true
    invalidates: readonly QueryKey[] | ((input: Input<K>) => readonly QueryKey[])
    commit?: (client: object, input: BaseInput<K>) => void
  }
  function write<K extends Name>(name: K, options: Removal<K>): MutationOperation<Input<K>, void>
  function write<K extends Name>(name: K, options: Change<K>): MutationOperation<Input<K>, Output<K>>
  function write<I, D>(name: Name, options: WriteOptions<I, D>): MutationOperation<I, D>
  function write<K extends Name, I, D>(name: K, options: Change<K> | Removal<K> | WriteOptions<I, D>) {
    if ("write" in options) {
      return mutation(feature, name, options)
    }
    if ("ignoreMissing" in options) {
      const { invalidates } = options
      return mutation<Input<K>, void>(feature, name, {
        write: async (client, input, signal) => {
          await untilRemoved(invoke(client, name, input, signal))
          signal.throwIfAborted()
          options.commit?.(client, input as BaseInput<K>)
        },
        invalidates
      })
    }
    const { invalidates } = options
    return mutation<Input<K>, Output<K>>(feature, name, {
      write: async (client, input, signal) => {
        const result = await invoke(client, name, input, signal)
        signal.throwIfAborted()
        options.commit?.(client, input as BaseInput<K>, result as BaseOutput<K>)
        return result
      },
      invalidates
    })
  }
  function subjects<K extends Name, Field extends keyof BaseOutput<K> & string>(
    name: K,
    {
      field,
      limit,
      refetchInterval
    }: {
      field: Field
      limit: number
      refetchInterval?: (data: SubjectRow<BaseOutput<K>, Field> | undefined) => number | false
    }
  ): QueryOperation<QuerySubject<Input<K>>, SubjectRow<Output<K>, Field>> {
    type Value = SubjectRow<Output<K>, Field>
    const batch = batchSubjects<Value>(feature, name, field, limit, async (client, subjectType, subjectIds, signal) => {
      const result = await invoke(client, name, { subjectType, subjectIds }, signal)
      return (result as Record<Field, Record<string, Value>>)[field]
    })
    const operation = query<QuerySubject<Input<K>>, Value>(feature, name, { read: batch, ...options(name) })
    if (refetchInterval) {
      operation.refetchInterval = refetchInterval as typeof operation.refetchInterval
    }
    return operation
  }
  // Private input (for example a draft approval flow) must not be used as a query key.
  function privateCall<K extends Name>(name: K): CommandOperation<Input<K>, Output<K>> {
    return command(feature, name, { write: (c, input, signal) => invoke(c, name, input, signal), invalidates: [] })
  }
  return { query: read, infiniteQuery: list, mutation: write, batchQuery: subjects, command: privateCall }
}
