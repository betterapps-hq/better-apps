import type { QueryData } from "better-apps/client"
import { endpointBuilder, type Access, type Feature, type ReadSourceOptions } from "./actions"
import { mutation, command, type CommandOperation, type MutationOperation, type QueryOperation } from "./operations"
import type { PageOperation } from "./pages"
import { forget, refresh, type Denial } from "./session"

export type Endpoint =
  | CommandOperation<never, unknown>
  | MutationOperation<never, unknown>
  | QueryOperation<never, unknown>
  | PageOperation<never, unknown>
export type Endpoints = Record<string, Endpoint>
export type RepositoryDefinition<T extends Endpoints> = { feature: string; endpoints: T }

export interface FeatureRepository<T extends Endpoints> extends RepositoryDefinition<T> {
  refresh(client: object): Promise<void>
  reset(client: object): void
}

type Calls = Record<string, { input: unknown; output: unknown }>
type Name<C> = keyof C & string

export type ClientQuery<R extends Calls, K extends Name<R>> = QueryOperation<R[K]["input"], R[K]["output"]>
export type ClientPage<R extends Calls, K extends Name<R>> = PageOperation<R[K]["input"], R[K]["output"]>
export type ClientMutation<R extends Calls, K extends Name<R>> = MutationOperation<R[K]["input"], R[K]["output"]>
export type ClientCommand<R extends Calls, K extends Name<R>> = CommandOperation<R[K]["input"], R[K]["output"]>

type ReadOptions<R extends Calls> = {
  feature: string
  key?: ReadSourceOptions["key"]
  access?: (name: Name<R>, input: QueryData, denial: Denial & { action: Name<R> }) => string
  read: (client: object, name: Name<R>, input: QueryData, signal: AbortSignal) => Promise<unknown>
}
type RowField<T> = { [K in keyof T]: T[K] extends readonly unknown[] ? K : never }[keyof T] & string
type ReadBuilder<R extends Calls, P extends Name<R>, Base extends Record<P, { output: unknown }>> = {
  query: <K extends Exclude<Name<R>, P>>(name: K) => ClientQuery<R, K>
  infiniteQuery: <K extends P>(name: K, options: { rows: RowField<Base[K]["output"]> }) => ClientPage<R, K>
}
type WriteBuilder<W extends Calls> = {
  mutation: <K extends Name<W>>(name: K) => ClientMutation<W, K>
  command: <K extends Name<W>>(name: K) => ClientCommand<W, K>
}
type Method = (input: never) => Promise<unknown>
type MethodName<W> = { [K in keyof W]: W[K] extends Method ? K : never }[keyof W] & string
type MethodBuilder<W> = {
  mutation<K extends MethodName<W>>(
    name: K
  ): W[K] extends Method ? MutationOperation<Parameters<W[K]>[0], Awaited<ReturnType<W[K]>>> : never
  command<K extends MethodName<W>>(
    name: K
  ): W[K] extends Method ? CommandOperation<Parameters<W[K]>[0], Awaited<ReturnType<W[K]>>> : never
}
type Dispatcher<W extends Calls> = {
  write: <K extends Name<W>>(name: K, input: W[K]["input"]) => Promise<W[K]["output"]>
}
/** Bind a client with a typed write(name, input) method instead of one method per action. */
export function dispatch<W extends Calls>(workflow: (client: never) => Dispatcher<W>) {
  return {
    dispatch: (client: object, name: Name<W>, input: W[Name<W>]["input"]) =>
      workflow(client as never).write(name, input)
  }
}

type Definition<B, Reads extends Endpoints = {}> = {
  endpoints<T extends Endpoints>(build: (builder: B) => T): FeatureRepository<Reads & T>
}
type FeatureOptions<F extends Feature> = { feature: F["id"]; access?: Access }
type WorkflowOptions<R extends Endpoints, W> = { reads: FeatureRepository<R>; workflow: W }

/** Standard actions use the feature's HTTP client. Custom reads share the same cache and pagination machinery. */
export function createRepository<F extends Feature, App = unknown>(
  options: FeatureOptions<F>
): Definition<ReturnType<typeof endpointBuilder<F, App>>>
export function createRepository<R extends Calls, P extends Name<R>, Base extends Record<P, { output: unknown }> = R>(
  options: ReadOptions<R>
): Definition<ReadBuilder<R, P, Base>>
export function createRepository<R extends Endpoints, W extends object>(
  options: WorkflowOptions<R, (client: never) => W>
): Definition<MethodBuilder<W>, R>
export function createRepository<R extends Endpoints, W extends Calls>(
  options: WorkflowOptions<R, ReturnType<typeof dispatch<W>>>
): Definition<WriteBuilder<W>, R>
export function createRepository(
  options:
    | ReadSourceOptions
    | WorkflowOptions<Endpoints, ((client: never) => object) | ReturnType<typeof dispatch<Calls>>>
): object {
  const { feature } = "reads" in options ? options.reads : options
  const builder = "workflow" in options ? workflowBuilder(feature, options.workflow) : endpointBuilder(options)
  return {
    endpoints(build: (definition: typeof builder) => Endpoints) {
      const endpoints = build(builder)
      if ("reads" in options) {
        for (const name of Object.keys(endpoints)) {
          if (Object.hasOwn(options.reads.endpoints, name)) {
            throw new Error(`Duplicate repository endpoint: ${feature}.${name}`)
          }
        }
      }
      return {
        feature,
        endpoints: "reads" in options ? { ...options.reads.endpoints, ...endpoints } : endpoints,
        refresh: (client: object) => refresh(client, [[feature]]),
        reset: (client: object) => forget(client, feature)
      }
    }
  }
}

function workflowBuilder(feature: string, workflow: ((client: never) => object) | ReturnType<typeof dispatch<Calls>>) {
  function change(name: string) {
    return {
      write(client: object, input: unknown) {
        if (typeof workflow !== "function") {
          return workflow.dispatch(client, name, input)
        }
        const actions = workflow(client as never) as Record<string, (input: unknown) => Promise<unknown>>
        return actions[name]!(input)
      },
      invalidates: []
    }
  }
  return {
    mutation: (name: string) => mutation(feature, name, change(name)),
    command: (name: string) => command(feature, name, change(name))
  }
}
