import {
  project,
  onFeatureReset,
  forget,
  queryClientFor,
  refresh,
  type Snapshot,
  type InfiniteData,
  type QueryOperation,
  type PageOperation
} from "@better-apps/query"
import type { BetterApp } from "better-apps"
import {
  BetterAppsClientError,
  untilRemoved,
  type BetterAppsClient,
  type CallOptions,
  type JsonValue,
  type Serialized
} from "better-apps/client"
import type { WorkflowsFeature } from "./feature"
import { limits } from "./limits"
import type { OneOfMany } from "./oneOfMany"
import type { OrganizationFlow } from "./orgFlows"
import { createWorkflowsRepository } from "./query"
import {
  effectOf,
  findRun,
  isSameView,
  readKey,
  refOf,
  revive,
  reviveFlow,
  reviveResult,
  reviveView,
  runsIn,
  type Loaded,
  type PagedName,
  type ReadName,
  type ReadRef,
  type Reads
} from "./reads"
import type { Decision } from "./schema"
import type { RunAndViewer } from "./viewRuns"
import { paged, workflowReads } from "./workflowReads"

export type { Loaded, PagedName, ReadName, Reads } from "./reads"

/** One read, as the store holds it. */
export type Read<Data = unknown> = {
  /** `ready` once there's something to show, and it stays so while it's read again. */
  state: "loading" | "ready" | "error"
  /** What was read last. It stays when a later read fails, unless the server refused to show it. */
  data: Data | null
  /** Why the latest read failed. */
  error: Error | null
  /** Whether something may have changed since. A hook that shows it reads it again. */
  stale: boolean
}

/** Everything the store holds, by the read's name and input. */
export type WorkflowsState = { reads: Readonly<Record<string, Read>> }

/** What the store has read as JSON carries it, for server rendering. */
export type DehydratedWorkflows = { reads: Record<string, JsonValue> }

/** What each write returns. `approve`, `reject`, `requestChanges` and `abstain` each call `respond` with their decision. */
export type Writes = {
  start: RunAndViewer
  startMany: { batch: string; results: OneOfMany<RunAndViewer>[] }
  approve: RunAndViewer
  reject: RunAndViewer
  requestChanges: RunAndViewer
  abstain: RunAndViewer
  retract: RunAndViewer
  approveMany: { results: ({ stepId: string } & OneOfMany<RunAndViewer>)[] }
  renew: RunAndViewer
  cancel: RunAndViewer
  extend: RunAndViewer
  reassign: RunAndViewer
  override: RunAndViewer
  remind: RunAndViewer
  createFlow: OrganizationFlow
  updateFlow: OrganizationFlow
  /** Nothing, also when someone else had already removed it. */
  removeFlow: undefined
}

export type WriteName = keyof Writes

/** The writes that save a response, one for each decision. */
type ResponseName = "approve" | "reject" | "requestChanges" | "abstain"

type Api = BetterAppsClient<BetterApp<readonly [WorkflowsFeature]>>["workflows"]

// An app typed only as `BetterApp` could have any flows.
type ApiOf<App> = BetterAppsClient<App> extends { workflows: infer Own } ? Own : Api

/** What an action takes, from the app's own type. */
type InputOf<App, Name extends string> =
  ApiOf<App> extends { [Each in Name]: (input: infer Input, options?: CallOptions) => unknown } ? Input : never

/** What a read takes, from the app's own type. The store adds a longer list's `cursor` and `limit`. */
export type ReadInput<App, Name extends ReadName> = Name extends "inbox" | "inboxCount" | "listFlows"
  ? undefined
  : Name extends PagedName
    ? Omit<NonNullable<InputOf<App, Name>>, "cursor" | "limit" | "orgId">
    : InputOf<App, Name>

/** What a write takes, from the app's own type. */
export type WriteInput<App, Name extends WriteName> = Name extends ResponseName
  ? Omit<InputOf<App, "respond">, "decision">
  : InputOf<App, Name>

/** The workflows client: a store, plus the reads and writes that fill it. */
export type WorkflowsClient<App = BetterApp> = {
  store: Snapshot<WorkflowsState>
  /** What the store holds of a read, or `undefined` when nothing has read it. */
  find<Name extends ReadName>(name: Name, input: ReadInput<App, Name>): Read<Reads[Name]["data"]> | undefined
  /** Reads from the server into the store. A longer list keeps as much as it had. */
  load<Name extends ReadName>(name: Name, input: ReadInput<App, Name>): Promise<void>
  /** Adds the next page to a list that's loaded. */
  loadMore<Name extends PagedName>(name: Name, input: ReadInput<App, Name>): Promise<void>
  /**
   * Makes a change, then puts its answer in every read that shows the run or flow. Whatever else it may have changed is
   * stale, and after a change to an organization's flow that's everything.
   */
  write<Name extends WriteName>(name: Name, input: WriteInput<App, Name>): Promise<Writes[Name]>
  /** Says that anything may have changed, such as when a live update arrives. What's on screen loads again. */
  refresh(): void
  /** Says that some reads are on screen, by key, and returns a function that says they're gone. For bindings. */
  show(keys: readonly string[]): () => void
  /** Loads those of some reads, by key, that are missing or stale. For bindings, which find any error in the store. */
  ensure(keys: readonly string[]): void
  /** Loads some reads again, by key. For bindings, which find any error in the store. */
  reload(keys: readonly string[]): Promise<void>
  /**
   * Empties the store, such as when the signed-in person changes without a page load. What's on screen loads again for
   * the new person. Calls still under way are cancelled and reject with an `ABORTED` error.
   */
  reset(): void
  /** Calls `listener` after each `reset()`. Returns a function that stops it. */
  onReset(listener: () => void): () => void
  /** What the store has read, as JSON can carry it, to send a server render's loads to the browser. */
  dehydrate(): DehydratedWorkflows
  /** Adds what `dehydrate` returned. */
  hydrate(snapshot: DehydratedWorkflows): void
}

const clients = new WeakMap<object, WorkflowsClient>()

/**
 * Creates the workflows store for a Better Apps client. Pass `typeof app` as the client's type to get the app's own
 * flows. Each Better Apps client has one store, so calling this again with the same client, as the hooks do, returns the
 * store already made.
 *
 * The store holds what the signed-in person could see. When someone else signs in without a page load, call `reset()` or
 * create a new Better Apps client.
 */
export function createWorkflowsClient<App = BetterApp>(client: BetterAppsClient<App>): WorkflowsClient<App> {
  let workflows = clients.get(queryClientFor(client))
  if (!workflows) {
    workflows = createClientFor(client, (client as unknown as { workflows: Api }).workflows)
    clients.set(queryClientFor(client), workflows)
  }
  return workflows as WorkflowsClient<App>
}

type Writers = { [Name in WriteName]: (input: never, options: CallOptions) => Promise<Writes[Name]> }

function writersFor(api: Api): Writers {
  type Answer = Promise<Serialized<RunAndViewer>>
  const one =
    <Input>(call: (input: Input, options: CallOptions) => Answer) =>
    async (input: Input, options: CallOptions) =>
      reviveView(await call(input, options))
  const respond = (decision: Decision) =>
    one(async (input: WriteInput<BetterApp<readonly [WorkflowsFeature]>, ResponseName>, options: CallOptions) =>
      api.respond({ ...input, decision }, options)
    )
  const flow =
    <Input>(call: (input: Input, options: CallOptions) => Promise<Serialized<{ flow: OrganizationFlow }>>) =>
    async (input: Input, options: CallOptions) =>
      reviveFlow((await call(input, options)).flow)
  return {
    start: one(api.start),
    startMany: async (input, options) => {
      const { batch, results } = await api.startMany(input, options)
      return { batch, results: results.map(reviveResult) }
    },
    approve: respond("approve"),
    reject: respond("reject"),
    requestChanges: respond("changes"),
    abstain: respond("abstain"),
    retract: one(api.retract),
    approveMany: async (input, options) => {
      const { results } = await api.approveMany(input, options)
      return { results: results.map((result) => ({ stepId: result.stepId, ...reviveResult(result) })) }
    },
    renew: one(api.renew),
    cancel: one(api.cancel),
    extend: one(api.extend),
    reassign: one(api.reassign),
    override: one(api.override),
    remind: one(api.remind),
    createFlow: flow(api.createFlow),
    updateFlow: flow(api.updateFlow),
    removeFlow: async (input, options) => {
      await untilRemoved(api.removeFlow(input, options))
      return undefined
    }
  }
}

/** Every run a write returned. */
function viewsIn(output: Exclude<Writes[WriteName], OrganizationFlow | undefined>): RunAndViewer[] {
  return "results" in output ? output.results.flatMap((result) => (result.ok ? [result] : [])) : [output]
}

/** Whether a call for many was refused for any of them. */
function hasRefusal(output: Exclude<Writes[WriteName], OrganizationFlow | undefined>): boolean {
  return "results" in output && output.results.some(({ ok }) => !ok)
}

const missing: Read = { state: "loading", data: null, error: null, stale: true }

// Reads expose one list. TanStack needs each original cursor and page to refetch the same window.
function updatePages(previous: InfiniteData<Loaded<unknown>> | undefined, list: Loaded<unknown>) {
  if (
    !previous ||
    previous.pages.at(-1)?.cursor !== list.cursor ||
    previous.pages.reduce((count, page) => count + page.items.length, 0) !== list.items.length
  ) {
    return { pages: [list], pageParams: [null] }
  }
  let offset = 0
  const pages = previous.pages.map((page) => {
    const start = offset
    offset += page.items.length
    return { ...page, items: list.items.slice(start, offset) }
  })
  return { ...previous, pages }
}

function createClientFor(client: object, api: Api): WorkflowsClient {
  const cache = queryClientFor(client)
  const repository = createWorkflowsRepository()
  type Value = Reads[ReadName]["data"]
  type Operation = QueryOperation<never, Value> | PageOperation<never, Loaded<unknown>>
  const operations = new Map<string, Operation>()
  for (const endpoint of Object.values(repository.endpoints)) {
    if ((endpoint.kind === "query" || endpoint.kind === "pages") && endpoint.action !== "statusMany") {
      operations.set(endpoint.action, endpoint as Operation)
    }
  }
  operations.set("preview", workflowReads<BetterApp>().read("preview"))
  const cacheKey = (key: string) => {
    const { name, input } = refOf(key)
    return ["workflows", name, input]
  }
  const { snapshot: store } = project<WorkflowsState>(client, "workflows", (entries) => {
    const reads: Record<string, Read> = {}
    for (const {
      queryKey: [, action, input],
      state
    } of entries) {
      const name = action as ReadName
      if (
        !operations.has(name) ||
        (state.status === "pending" && state.fetchStatus === "idle" && !state.isInvalidated)
      ) {
        continue
      }
      const key = readKey(name, input as never)
      const pages = paged.has(name) ? (state.data as InfiniteData<Loaded<unknown>> | undefined)?.pages : undefined
      const data = pages
        ? { items: pages.flatMap((page) => page.items), cursor: pages.at(-1)?.cursor ?? null }
        : state.data
      const initial = state.error ? "error" : "loading"
      reads[key] = {
        state: data !== undefined ? "ready" : initial,
        data: data ?? null,
        error: state.error,
        stale: state.isInvalidated && state.fetchStatus === "idle"
      }
    }
    return { reads }
  })
  const writers = writersFor(api)
  const resetListeners = new Set<() => void>()
  // reset() cancels calls still under way, so one waiting on its headers never goes out as the next person.
  let calls = new AbortController()
  onFeatureReset(client, "workflows", () => {
    calls.abort()
    calls = new AbortController()
    changedAt.clear()

    for (const listener of Array.from(resetListeners)) {
      listener()
    }
  })
  const fetching = (key: string) => cache.getQueryState(cacheKey(key))?.fetchStatus === "fetching"
  /** How many hooks show each read. */
  const shown = new Map<string, number>()
  /** Counts changes to the store, and when each read last changed, to tell which came after a write began. */
  let changeCount = 0
  const changedAt = new Map<string, number>()

  const readAt = (key: string): Read | undefined => store.getSnapshot().reads[key]
  const put = (changes: ReadonlyMap<string, Read>) => {
    if (changes.size > 0) {
      changeCount += 1
      for (const key of changes.keys()) {
        changedAt.set(key, changeCount)
      }
      for (const [key, read] of changes) {
        const queryKey = cacheKey(key)
        void cache.cancelQueries({ queryKey, exact: true })
        if (read.state === "ready" && !read.error) {
          if (paged.has(refOf(key).name)) {
            cache.setQueryData<InfiniteData<Loaded<unknown>>>(queryKey, (previous) =>
              updatePages(previous, read.data as Loaded<unknown>)
            )
          } else {
            cache.setQueryData(queryKey, read.data)
          }
        }
        if (read.stale) {
          void cache.invalidateQueries({ queryKey, exact: true, refetchType: "none" })
        }
      }
    }
  }

  const changedSince = (key: string, moment: number) => (changedAt.get(key) ?? 0) > moment

  /** What each list says of the run that a read of its own is about, unless the list may be out of date. */
  function findListed(key: string): { listKey: string; view: RunAndViewer }[] {
    const ref = refOf(key)
    if (ref.name !== "get" && ref.name !== "getLatest") {
      return []
    }
    return Object.entries(store.getSnapshot().reads).flatMap(([listKey, { state, stale, error, data }]) => {
      const list = refOf(listKey)
      const isCurrent = state === "ready" && !stale && !error && !fetching(listKey)
      const view = isCurrent ? findRun(ref, list, runsIn(list, data)) : undefined
      return view ? [{ listKey, view }] : []
    })
  }

  /**
   * Has each run's own read, such as a row's, follow a list that was read by a call that began at `beganAt`. One that
   * changed during that call may be newer than the list, so it's read again instead.
   */
  function followList(listKey: string, runs: readonly RunAndViewer[], beganAt: number) {
    const list = refOf(listKey)
    const changes = new Map<string, Read>()
    for (const [key, read] of runs.length > 0 ? Object.entries(store.getSnapshot().reads) : []) {
      // One still on its way is compared when it lands.
      const view = fetching(key) ? undefined : findRun(refOf(key), list, runs)
      if (view && !isSameView(read.data, view)) {
        const isOverlapped = changedSince(key, beganAt)
        changes.set(key, isOverlapped ? { ...read, stale: true } : { ...read, state: "ready", data: view, error: null })
      }
    }
    put(changes)
  }

  /** Reads a run again when a list that landed during its call, which began at `beganAt`, says otherwise. */
  function checkAgainstLists(key: string, beganAt: number) {
    const isOutdone = findListed(key).some(
      ({ listKey, view }) => changedSince(listKey, beganAt) && !isSameView(readAt(key)?.data, view)
    )
    if (isOutdone) {
      outdate([key])
    }
  }

  async function loadOne(key: string, ref = refOf(key), more = false, status?: () => Promise<Value>) {
    const op = operations.get(ref.name)!
    const { signal } = calls
    const beganAt = ++changeCount
    changedAt.set(key, beganAt)
    const input = ref.input as never
    try {
      if (op.kind === "pages") {
        if (more) {
          await op.more(client, input)
        } else {
          await cache.infiniteQuery({ ...op.options(client, input), staleTime: 0 })
        }
      } else {
        const config = op.options(client, input)
        await cache.query({ ...config, queryFn: status ?? config.queryFn, staleTime: 0 })
      }
    } catch (error) {
      if (signal.aborted) {
        throw new BetterAppsClientError("ABORTED", "The request was cancelled.", { status: 0 })
      }
      if (readAt(key)?.error) {
        throw error
      }
      return
    }
    changedAt.set(key, ++changeCount)
    const data = cache.getQueryData<InfiniteData<Loaded<unknown>>>(cacheKey(key))
    const runs =
      op.kind === "pages"
        ? (more ? data?.pages.slice(-1) : data?.pages)?.flatMap((page) => runsIn(ref, page) ?? [])
        : []
    followList(key, runs ?? [], beganAt)
    checkAgainstLists(key, beganAt)
  }

  async function loadKeys(keys: readonly string[]) {
    const statuses = keys.filter((key) => refOf(key).name === "status")
    const loads = keys.filter((key) => refOf(key).name !== "status").map((key) => loadOne(key))
    for (let i = 0; i < statuses.length; i += limits.bulk) {
      const batch = statuses.slice(i, i + limits.bulk)
      const records = batch.map((key) => refOf(key).input as Reads["status"]["input"])
      const answer = api.statusMany({ records }, { signal: calls.signal })
      for (const [index, key] of batch.entries()) {
        loads.push(loadOne(key, refOf(key), false, async () => (await answer).statuses[index] ?? null))
      }
    }
    await Promise.all(loads)
  }

  /** Marks reads as out of date and drops answers still on their way to them. */
  function outdate(keys: readonly string[]) {
    const changes = new Map<string, Read>()
    for (const key of keys) {
      changes.set(key, { ...missing, ...readAt(key), stale: true })
    }
    put(changes)
  }

  const outdateAll = () => outdate(Object.keys(store.getSnapshot().reads))

  /** What a write's answer did to one read, or `null` when it's as it was. */
  function apply<Name extends ReadName>({ name, input }: ReadRef<Name>, read: Read, view: RunAndViewer): Read | null {
    const effect = effectOf[name]({ input, data: read.data as Reads[Name]["data"] | null }, view)
    if (!effect) {
      return null
    }
    const { data, stale } = effect
    return { ...read, ...(data === null ? {} : { data, state: "ready", error: null }), stale: stale || read.stale }
  }

  /**
   * Puts the runs a write returned in what shows them. A read that changed since the write began, such as by another
   * write, may already hold something newer than this answer, so it keeps what it has and is read again.
   */
  function putViews(views: readonly RunAndViewer[], beganAt: number) {
    const changes = new Map<string, Read>()
    for (const [key, read] of Object.entries(store.getSnapshot().reads)) {
      for (const view of views) {
        const changed = apply(refOf(key), changes.get(key) ?? read, view)
        if (changed) {
          const isOverlapped = changedSince(key, beganAt)
          changes.set(key, isOverlapped ? { ...(read.data === null ? changed : read), stale: true } : changed)
        }
      }
    }
    put(changes)
  }

  /** A flow decides who can start what, so a change to one can show in any read. */
  function putFlow(flow: OrganizationFlow) {
    outdateAll()
    const key = readKey("getFlow", { flow: flow.key })
    const read = readAt(key) as Read<OrganizationFlow> | undefined
    // A newer version may have been read since this change was made.
    const isOlder = read?.data ? read.data.version > flow.version : false
    if (read && !isOlder) {
      put(new Map([[key, { state: "ready", data: flow, error: null, stale: false }]]))
    }
  }

  return {
    store,
    find: (name, input) => readAt(readKey(name, input as never)) as never,
    async load(name, input) {
      const key = readKey(name, input as never)
      // An answer that something outdated on its way is dropped, so without an earlier one there's nothing to find yet.
      do {
        await loadOne(key)
      } while (readAt(key)?.state === "loading" && !fetching(key))
    },
    async loadMore(name, input) {
      const key = readKey(name, input as never)
      const { data, stale } = readAt(key) ?? missing
      const held = data as Loaded<unknown> | null
      if (!held?.cursor) {
        return
      }
      const { signal } = calls
      try {
        await loadOne(key, refOf(key), true)
      } finally {
        if (stale && !signal.aborted) {
          outdate([key])
        }
      }
    },
    async write(name, input) {
      const { signal } = calls
      const beganAt = changeCount
      try {
        const output = await writers[name](input as never, { signal })
        if (signal.aborted) {
          return output
        }
        if (output === undefined) {
          outdateAll()
        } else if ("definition" in output) {
          putFlow(output)
        } else {
          putViews(viewsIn(output), beganAt)
          if (hasRefusal(output)) {
            outdateAll()
          }
        }
        await refresh(client, [["workflows", "statusMany"]])
        return output
      } catch (error) {
        // A refusal often means the page is out of date, such as when someone else has ended the step.
        if (!signal.aborted) {
          outdateAll()
        }
        throw error
      }
    },
    refresh: outdateAll,
    show(keys) {
      for (const key of keys) {
        shown.set(key, (shown.get(key) ?? 0) + 1)
      }
      return () => {
        const gone: string[] = []
        for (const key of keys) {
          const left = (shown.get(key) ?? 1) - 1
          if (left > 0) {
            shown.set(key, left)
          } else {
            shown.delete(key)
            gone.push(key)
          }
        }
        // Nothing keeps it current now, so it's read again when it's next on screen. Whatever shows it again in the same
        // update takes it over as it is, as React's strict mode has every component do once.
        queueMicrotask(() => outdate(gone.filter((key) => !shown.has(key) && readAt(key) !== undefined)))
      }
    },
    ensure(keys) {
      const listed = new Map<string, Read>()
      const needed: string[] = []
      for (const key of new Set(keys)) {
        const read = readAt(key)
        if (fetching(key) || (read && !read.stale)) {
          continue
        }
        // A list on screen already has the runs its rows are about, so they needn't read their own. When two lists say
        // different things of one, either could be the older.
        const [first, ...others] = read ? [] : findListed(key)
        if (first && others.every(({ view }) => isSameView(first.view, view))) {
          listed.set(key, { state: "ready", data: first.view, error: null, stale: false })
        } else {
          needed.push(key)
        }
      }
      put(listed)
      loadKeys(needed).catch(() => undefined)
    },
    reload: async (keys) => loadKeys([...new Set(keys)]).catch(() => undefined),
    reset() {
      forget(client, "workflows")
    },
    onReset(listener) {
      resetListeners.add(listener)
      return () => void resetListeners.delete(listener)
    },
    dehydrate() {
      const ready = Object.entries(store.getSnapshot().reads).filter(([, { state }]) => state === "ready")
      // Through JSON on purpose, so dates become the strings a server render sends.
      const json = JSON.stringify({ reads: Object.fromEntries(ready.map(([key, { data }]) => [key, data])) })
      return JSON.parse(json) as DehydratedWorkflows
    },
    hydrate({ reads }) {
      put(
        new Map(
          // A route loader can return an older snapshot while a live refresh is already in flight.
          Object.entries(reads)
            .filter(([key]) => !fetching(key))
            .map(([key, data]) => [
              key,
              { state: "ready", data: revive[refOf(key).name](data as never), error: null, stale: false }
            ])
        )
      )
    }
  }
}
