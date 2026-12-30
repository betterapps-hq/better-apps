// The framework-free browser half of workflows: a store of what's been read, which any framework binds to, and writes
// that put their answers in it. It imports no server code.
import type { BetterApp } from "better-apps"
import {
  BetterAppsClientError,
  createStore,
  largestPage,
  pageSize,
  untilRemoved,
  type BetterAppsClient,
  type CallOptions,
  type JsonValue,
  type Serialized,
  type Store
} from "better-apps/client"
import type { WorkflowsFeature } from "./feature.js"
import { limits } from "./limits.js"
import type { OneOfMany } from "./oneOfMany.js"
import type { OrganizationFlow } from "./orgFlows.js"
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
} from "./reads.js"
import type { Decision } from "./schema.js"
import type { RunAndViewer } from "./viewRuns.js"

export type { Loaded, PagedName, ReadName, Reads } from "./reads.js"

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
  store: Store<WorkflowsState>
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
  let workflows = clients.get(client)
  if (!workflows) {
    workflows = createClientFor((client as unknown as { workflows: Api }).workflows)
    clients.set(client, workflows)
  }
  return workflows as WorkflowsClient<App>
}

type LoadOptions = CallOptions & {
  /** The page to start at, or `null` for the first. */
  cursor: string | null
  /** How many items a longer list should have. */
  wanted: number
}

type Loaders = {
  [Name in ReadName]: (input: Reads[Name]["input"], options: LoadOptions) => Promise<Serialized<Reads[Name]["data"]>>
}

type Writers = { [Name in WriteName]: (input: never, options: CallOptions) => Promise<Writes[Name]> }

/** Reads pages one after another until there are as many items as wanted. */
async function readPages<Item>(
  { cursor, wanted, signal }: LoadOptions,
  readPage: (page: { cursor?: string; limit: number }, options: CallOptions) => Promise<Loaded<Item>>
): Promise<Loaded<Item>> {
  const items: Item[] = []
  let next = cursor
  do {
    const limit = Math.min(largestPage, wanted - items.length)
    const page = await readPage(next === null ? { limit } : { limit, cursor: next }, { signal })
    items.push(...page.items)
    next = page.cursor
  } while (next !== null && items.length < wanted)
  return { items, cursor: next }
}

function loadersFor(api: Api): Loaders {
  return {
    get: async (input, { signal }) => api.get(input, { signal }),
    getLatest: async (input, { signal }) => api.getLatest(input, { signal }),
    list: async (input, options) =>
      // A record has one latest run for each spot and flow, and a page draws them all.
      readPages(input.latest ? { ...options, wanted: Number.POSITIVE_INFINITY } : options, async (page, call) => {
        const { runs, cursor } = await api.list({ ...input, ...page }, call)
        return { items: runs, cursor }
      }),
    listCheckRuns: async (input, options) =>
      readPages(options, async (page, call) => {
        const { runs, cursor } = await api.listCheckRuns({ ...input, ...page }, call)
        return { items: runs, cursor }
      }),
    inbox: async (_input, options) => readPages(options, async (page, call) => api.inbox(page, call)),
    inboxCount: async (_input, { signal }) => (await api.inboxCount(undefined, { signal })).count,
    history: async (input, options) =>
      readPages(options, async (page, call) => {
        const { entries, cursor } = await api.history({ ...input, ...page }, call)
        return { items: entries, cursor }
      }),
    // `status` alone refuses a record the caller can't see, and this says `null` as it does for a list.
    status: async (input, { signal }) => (await api.statusMany({ records: [input] }, { signal })).statuses[0] ?? null,
    preview: async (input, { signal }) => api.preview(input, { signal }),
    listFlows: async (_input, { signal }) => (await api.listFlows(undefined, { signal })).flows,
    getFlow: async (input, { signal }) => (await api.getFlow(input, { signal })).flow,
    organizationHistory: async (input, options) =>
      readPages(options, async (page, call) => {
        const { entries, cursor } = await api.organizationHistory({ ...input, ...page }, call)
        return { items: entries, cursor }
      })
  }
}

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

/** What a call read for one key. */
type Answer = {
  data: unknown
  /** The runs it read just now, when it's a list of them. A next page's answer also holds the pages before it. */
  runs?: readonly RunAndViewer[]
}

/** Whether a call for many was refused for any of them. */
function hasRefusal(output: Exclude<Writes[WriteName], OrganizationFlow | undefined>): boolean {
  return "results" in output && output.results.some(({ ok }) => !ok)
}

const refusals: readonly string[] = ["UNAUTHENTICATED", "FORBIDDEN", "NOT_FOUND"]

/** Whether the server said the caller can't see what they asked for, rather than failing to answer. */
function isRefusal(error: unknown): boolean {
  return error instanceof BetterAppsClientError && refusals.includes(error.code)
}

/** How many items a longer list has, or a first page's worth. */
function heldItems(read: Read | undefined): number {
  const { items = [] } = (read?.data ?? {}) as Partial<Loaded<unknown>>
  return Math.max(pageSize, items.length)
}

const missing: Read = { state: "loading", data: null, error: null, stale: true }

function createClientFor(api: Api): WorkflowsClient {
  const store = createStore<WorkflowsState>({ reads: {} })
  const loaders = loadersFor(api)
  const writers = writersFor(api)
  const resetListeners = new Set<() => void>()
  // reset() cancels calls still under way, so one waiting on its headers never goes out as the next person.
  let calls = new AbortController()
  /** The latest call for each read. An answer from any other call is out of date, so it's dropped. */
  const latestCalls = new Map<string, object>()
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
      store.setState(({ reads }) => ({ reads: { ...reads, ...Object.fromEntries(changes) } }))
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
      const isCurrent = state === "ready" && !stale && !error && !latestCalls.has(listKey)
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
      const view = latestCalls.has(key) ? undefined : findRun(refOf(key), list, runs)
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

  /** Makes one call for some reads and puts its answers in the store, in the order of the keys. */
  async function fill(keys: readonly string[], call: (signal: AbortSignal) => Promise<readonly Answer[]>) {
    const current = {}
    for (const key of keys) {
      latestCalls.set(key, current)
    }
    /** Puts each answer that's still wanted in the store, and returns their keys. */
    const settle = (answer: (key: string, index: number) => Partial<Read>) => {
      const changes = new Map<string, Read>()
      for (const [index, key] of keys.entries()) {
        if (latestCalls.get(key) === current) {
          latestCalls.delete(key)
          changes.set(key, { ...missing, ...readAt(key), ...answer(key, index) })
        }
      }
      put(changes)
      return changes
    }
    put(
      new Map(
        keys.map((key) => {
          const held = readAt(key) ?? missing
          return [key, { ...held, state: held.state === "ready" ? "ready" : "loading", error: null, stale: false }]
        })
      )
    )
    const beganAt = changeCount
    try {
      const answers = await call(calls.signal)
      const settled = settle((_key, index) => ({ state: "ready", data: answers[index]?.data, error: null }))
      for (const [index, key] of keys.entries()) {
        if (settled.has(key)) {
          followList(key, answers[index]?.runs ?? [], beganAt)
          checkAgainstLists(key, beganAt)
        }
      }
    } catch (error) {
      // What was shown before a refusal may be another person's, such as when someone signed in from another tab.
      settle((key) => {
        const isKept = readAt(key)?.state === "ready" && !isRefusal(error)
        return { ...(isKept ? {} : { state: "error", data: null }), error: toError(error) }
      })
      throw error
    }
  }

  async function callFor<Name extends ReadName>(
    { name, input }: ReadRef<Name>,
    options: LoadOptions
  ): Promise<Reads[Name]["data"]> {
    return revive[name](await loaders[name](input, options))
  }

  async function loadOne(key: string) {
    const wanted = heldItems(readAt(key))
    const ref = refOf(key)
    await fill([key], async (signal) => {
      const data = await callFor(ref, { signal, cursor: null, wanted })
      return [{ data, runs: runsIn(ref, data) }]
    })
  }

  /** Reads the status of many records in as few calls as it can. */
  async function loadStatuses(keys: readonly string[]) {
    const pages: string[][] = []
    for (let start = 0; start < keys.length; start += limits.bulk) {
      pages.push(keys.slice(start, start + limits.bulk))
    }
    await Promise.all(
      pages.map(async (page) =>
        fill(page, async (signal) => {
          const records = page.map(refOf).flatMap((ref) => (ref.name === "status" ? [ref.input] : []))
          return (await api.statusMany({ records }, { signal })).statuses.map((data) => ({ data }))
        })
      )
    )
  }

  async function loadKeys(keys: readonly string[]) {
    const statuses = keys.filter((key) => refOf(key).name === "status")
    const others = keys.filter((key) => !statuses.includes(key))
    await Promise.all([...others.map(loadOne), loadStatuses(statuses)])
  }

  /** Marks reads as out of date and drops answers still on their way to them. */
  function outdate(keys: readonly string[]) {
    const changes = new Map<string, Read>()
    for (const key of keys) {
      latestCalls.delete(key)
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
          latestCalls.delete(key)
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
      } while (readAt(key)?.state === "loading" && !latestCalls.has(key))
    },
    async loadMore(name, input) {
      const key = readKey(name, input as never)
      const { data, stale } = readAt(key) ?? missing
      const held = data as Loaded<unknown> | null
      if (!held?.cursor) {
        return
      }
      const { cursor } = held
      const { signal: person } = calls
      const isCurrent = !stale && !latestCalls.has(key)
      try {
        await fill([key], async (signal) => {
          const more = (await callFor(refOf(key), { signal, cursor, wanted: pageSize })) as Loaded<unknown>
          const data = { items: [...held.items, ...more.items], cursor: more.cursor }
          return [{ data, runs: runsIn(refOf(key), more) }]
        })
      } finally {
        // The page's own call says nothing about the items before it, whether it worked or not.
        if (!isCurrent && !person.aborted) {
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
        if (latestCalls.has(key) || (read && !read.stale)) {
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
      calls.abort()
      calls = new AbortController()
      latestCalls.clear()
      changedAt.clear()
      store.setState({ reads: {} })
      for (const listener of Array.from(resetListeners)) {
        listener()
      }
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
          Object.entries(reads).map(([key, data]) => [
            key,
            { state: "ready", data: revive[refOf(key).name](data as never), error: null, stale: false }
          ])
        )
      )
    }
  }
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error))
}
