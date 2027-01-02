import { MutationObserver, type QueryKey } from "@tanstack/query-core"
import { queryClientFor, refresh, featureSignal, type Denial, type Permission } from "./session"

export type Args<Input> = undefined extends Input ? [input?: Input] : [input: Input]
export type QueryOperation<Input, Data> = {
  kind: "query"
  action: string
  /** How often a mounted view should refresh this result, in milliseconds. */
  refetchInterval?(data: Data | undefined): number | false
  key: (input: Input, client?: object) => QueryKey
  options: (
    client: object,
    input: Input
  ) => {
    queryKey: QueryKey
    queryFn: (context: { signal: AbortSignal }) => Promise<Data>
    meta: { permission?: Permission }
  }
  run: (client: object, ...args: Args<Input>) => Promise<Data>
}

export type MutationOperation<Input, Data> = {
  kind: "mutation"
  options: (client: object) => { mutationKey: QueryKey; mutationFn: (input: Input) => Promise<Data> }
  run: (client: object, ...args: Args<Input>) => Promise<Data>
}

export type ReadOptions<Input, Data> = {
  read: (client: object, input: Input, signal: AbortSignal) => Promise<Data>
  /** Project only the identity of this view, including every filter that changes the result. */
  key?: (input: Input, client?: object) => unknown
  refetchOnDenial?: (denial: Denial) => boolean
  access?: (input: Input, status: Denial["status"], action: string) => string
}

export function query<Input = void, Data = unknown>(
  feature: string,
  action: string,
  definition: ReadOptions<Input, Data>
): QueryOperation<Input, Data> {
  const key = (input: Input, client?: object) => [
    feature,
    action,
    definition.key ? definition.key(input, client) : input
  ]
  const options = (client: object, input: Input) => {
    const access = definition.access
    return {
      queryKey: key(input, client),
      queryFn: ({ signal }: { signal: AbortSignal }) => definition.read(client, input, signal),
      meta: access
        ? {
            refetchOnDenial: definition.refetchOnDenial,
            permission: ({ action, status }: Denial) => access(input, status, action)
          }
        : {}
    }
  }
  return {
    kind: "query",
    action,
    key,
    options,
    run: (client, ...[input]) => queryClientFor(client).query(options(client, input as Input))
  }
}

export type WriteOptions<Input, Data> = {
  write: (client: object, input: Input, signal: AbortSignal) => Promise<Data>
  invalidates: readonly QueryKey[] | ((input: Input, result: Data) => readonly QueryKey[])
}

export function mutation<Input, Data>(
  feature: string,
  action: string,
  definition: WriteOptions<Input, Data>
): MutationOperation<Input, Data> {
  function options(client: object) {
    const signal = featureSignal(client, feature)
    return {
      mutationKey: [feature, action],
      async mutationFn(input: Input) {
        signal.throwIfAborted()
        const data = await definition.write(client, input, signal)
        signal.throwIfAborted()
        const { invalidates } = definition
        await refresh(client, typeof invalidates === "function" ? invalidates(input, data) : invalidates)
        signal.throwIfAborted()
        return data
      }
    }
  }
  return {
    kind: "mutation",
    options,
    async run(client, ...[input]) {
      const observer = new MutationObserver(queryClientFor(client), options(client))
      try {
        return await observer.mutate(input as Input)
      } finally {
        // Imperative callers have no component unmount to release the observer.
        observer.reset()
      }
    }
  }
}

/** A write whose arguments and result must never be retained in mutation state. */
export type CommandOperation<Input, Data> = {
  kind: "command"
  run: (client: object, ...args: Args<Input>) => Promise<Data>
}
export function command<Input, Data>(
  feature: string,
  action: string,
  definition: WriteOptions<Input, Data>
): CommandOperation<Input, Data> {
  const operation = mutation(feature, action, definition)
  return { kind: "command", run: (client, ...[input]) => operation.options(client).mutationFn(input as Input) }
}
