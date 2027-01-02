import type { QueryKey } from "@tanstack/query-core"
import { queryKey, untilRemoved } from "better-apps/client"
import type { BetterAppsClient, FeatureClient } from "better-apps/client"
import {
  command,
  type CommandOperation,
  query,
  mutation,
  type MutationOperation,
  type QueryOperation
} from "./operations"
import { pages, type PageOperation } from "./pages"
import { type Denial } from "./session"
import { batchSubjects } from "./subjects"

type Feature = { id: string; actions: object }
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
type Access = (action: string, input: Record<string, unknown>, denial: Denial) => string

function permissionGroup(name: string, input: object, { status }: Denial) {
  if (status === 401) {
    return "session"
  }
  return status === 404 ? queryKey(name, input) : name
}

/** Adapts public actions only. The app's client supplies the configured subject, emoji and schema types. */
export function actions<F extends Feature, App = unknown>(feature: F["id"], access: Access = permissionGroup) {
  type Name = ActionName<F>
  type Input<K extends Name> = InputOfAction<F, App, K>
  type Output<K extends Name> = OutputOfAction<F, App, K>
  function invoke<K extends Name>(client: object, name: K, input: unknown, signal: AbortSignal) {
    const api = client as BetterAppsClient
    return api.$call(feature, name, input, { signal }) as Promise<Output<K>>
  }
  const permission = (name: string) => (input: unknown, status: Denial["status"], action: string) =>
    access(name, (input ?? {}) as Record<string, unknown>, { status, action })
  function read<K extends Name>(name: K): QueryOperation<Input<K>, Output<K>> {
    return query(feature, name, { read: (c, input, s) => invoke(c, name, input, s), access: permission(name) })
  }
  function list<K extends Name>(
    name: K,
    onError?: (client: object, input: PageInput<InputOfAction<F, unknown, K>>, error: unknown) => void
  ): PageOperation<PageInput<Input<K>>, Output<K>> {
    return pages<PageInput<Input<K>>, Output<K>>(feature, name, {
      read: async (c, input, s, cursor) => {
        try {
          return await invoke(c, name, cursor === null ? input : Object.assign({}, input, { cursor }), s)
        } catch (error) {
          if (!s.aborted) {
            onError?.(c, input as PageInput<InputOfAction<F, unknown, K>>, error)
          }
          throw error
        }
      },
      access: permission(name)
    })
  }
  function write<K extends Name>(
    name: K,
    invalidates: (input: InputOfAction<F, unknown, K>, output: Output<K>) => readonly QueryKey[],
    commit?: (client: object, input: InputOfAction<F, unknown, K>, output: OutputOfAction<F, unknown, K>) => void
  ): MutationOperation<Input<K>, Output<K>> {
    return mutation(feature, name, {
      write: async (c, input, s) => {
        const result = await invoke(c, name, input, s)
        s.throwIfAborted()
        commit?.(c, input as InputOfAction<F, unknown, K>, result as OutputOfAction<F, unknown, K>)
        return result
      },
      invalidates: (input, output) => invalidates(input as InputOfAction<F, unknown, K>, output)
    })
  }

  function remove<K extends Name>(
    name: K,
    invalidates: (input: InputOfAction<F, unknown, K>) => readonly QueryKey[],
    commit?: (client: object, input: InputOfAction<F, unknown, K>) => void
  ): MutationOperation<Input<K>, void> {
    return mutation(feature, name, {
      write: async (c, input, s) => {
        await untilRemoved(invoke(c, name, input, s))
        s.throwIfAborted()
        commit?.(c, input as InputOfAction<F, unknown, K>)
      },
      invalidates: (input) => invalidates(input as InputOfAction<F, unknown, K>)
    })
  }
  function subjects<K extends Name, Field extends keyof OutputOfAction<F, unknown, K>>(
    name: K,
    field: Field,
    max: number
  ): QueryOperation<QuerySubject<Input<K>>, SubjectRow<Output<K>, Field>> {
    type Value = SubjectRow<Output<K>, Field>
    const load = batchSubjects<Value>(max, async (client, subjectType, subjectIds, signal) => {
      const result = await invoke(client, name, { subjectType, subjectIds }, signal)
      return (result as Record<Field, Record<string, Value>>)[field]
    })
    return query(feature, name, { read: load, access: permission(name) })
  }
  // Private input (for example a draft approval flow) must not be used as a query key.
  function preview<K extends Name>(name: K): CommandOperation<Input<K>, Output<K>> {
    return command(feature, name, { write: (c, input, signal) => invoke(c, name, input, signal), invalidates: [] })
  }
  return { read, list, write, remove, subjects, preview }
}
