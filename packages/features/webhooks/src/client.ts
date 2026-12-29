// The browser half of webhooks, for any framework: a store of what's been read, and the calls that change it. It
// imports nothing that only a server needs.
import type { BetterApp } from "better-apps"
import {
  BetterAppsClientError,
  createStore,
  untilRemoved,
  type BetterAppsClient,
  type CallOptions,
  type Serialized,
  type Store
} from "better-apps/client"
import type { WebhookEventOf, WebhookEventType } from "./appTypes.js"
import type { WebhooksFeature } from "./feature.js"
import { largestPage, pageSize } from "./limits.js"
import type {
  EventTypeExample,
  NewWebhookConnectionSecret,
  NewWebhookSecret,
  OfferedEventType,
  ReceivedEvent,
  ReceivedEventWithPayload,
  WebhookAttempt,
  WebhookConnection,
  WebhookConnectionSecret,
  WebhookDelivery,
  WebhookDestinationWithCounts,
  WebhookSecret,
  WebhookTarget
} from "./records.js"
import type { WebhookEvent } from "./verify.js"

type Api = BetterAppsClient<BetterApp<readonly [WebhooksFeature]>>["webhooks"]

// An app typed only as `BetterApp` could have any schema.
type ApiOf<App> = BetterAppsClient<App> extends { webhooks: infer Own } ? Own : Api

type CallName = keyof Api

/** What the server takes, before the app's events narrow it. */
type SentInput<App, Name extends CallName> =
  ApiOf<App> extends { [Each in Name]: (input: infer Input, options?: CallOptions) => unknown }
    ? NonNullable<Input>
    : never

type OwnName<App> = Exclude<WebhookEventType<App>, "*">

/** The name of an event that a destination can choose. It's any text for an app typed only as `BetterApp`. */
export type EventName<App = BetterApp> = [OwnName<App>] extends [never] ? string : OwnName<App>

/** What a destination can choose: some events by name, or only `*` for all of them. */
export type ChosenEvent<App = BetterApp> = EventName<App> | "*"

type MetadataIn<App> =
  ApiOf<App> extends { get: (...args: never[]) => Promise<{ destination: { metadata: infer Metadata } }> }
    ? Metadata
    : never

type QueueOf<App> =
  ApiOf<App> extends { get: (...args: never[]) => Promise<{ destination: { queue: infer Queue } }> }
    ? Exclude<Queue, null>
    : never

/** A destination in a browser, where each date is ISO text. */
export type ShownDestination<App = BetterApp> = WebhookTarget<QueueOf<App>> &
  Omit<Serialized<WebhookDestinationWithCounts<null, never>>, "url" | "queue" | "metadata" | "events"> & {
    /** The app's own data, with the type of its schema. Null without one. */
    metadata: MetadataIn<App>
    /** The events it chose, by name, or only `*` for all of them. */
    events: ChosenEvent<App>[]
  }

/** A delivery in a browser. */
export type ShownDelivery<App = BetterApp> = Omit<Serialized<WebhookDelivery>, "event"> & {
  event: Omit<Serialized<WebhookDelivery>["event"], "type"> & { type: EventName<App> | "webhook.test" }
}

/** A delivery with what's sent, which is one of the app's events or a test. */
export type ShownDeliveryWithPayload<App = BetterApp> = ShownDelivery<App> & {
  /** The body of its requests. */
  payload: [OwnName<App>] extends [never] ? Serialized<WebhookEvent> : WebhookEventOf<App>
}

/** An event that a destination can choose, with what its `data` looks like. */
export type ShownEventType<App = BetterApp, Type extends EventName<App> = EventName<App>> = Omit<
  Serialized<EventTypeExample>,
  "type" | "example"
> & {
  type: Type
  /** Null when the app gave no example. */
  example:
    | ([OwnName<App>] extends [never]
        ? Serialized<EventTypeExample>["example"]
        : Extract<WebhookEventOf<App>, { type: Type }>["data"])
    | null
}

/** A kind of queue that a destination can be, with what someone needs to know to let the app in. */
export type ShownQueueType<App = BetterApp> =
  ApiOf<App> extends { listQueueTypes: (...args: never[]) => Promise<{ queueTypes: (infer QueueType)[] }> }
    ? QueueType
    : never

/** The names of the app's sources. It's any text for an app typed only as `BetterApp`. */
export type SourceName<App = BetterApp> =
  SentInput<App, "listSourceEvents"> extends { source: infer Name extends string } ? Name : never

/** The names of the sources that customers can connect. It's any text for an app typed only as `BetterApp`. */
export type ConnectableName<App = BetterApp> =
  SentInput<App, "createConnection"> extends { source: infer Name extends string } ? Name : never

/** What the app gets webhooks from, by the names that the app's code has. */
export type ShownSource<App = BetterApp> =
  ApiOf<App> extends { listSources: (...args: never[]) => Promise<{ sources: (infer Source)[] }> } ? Source : never

/** A customer's own system that sends to the app, in a browser. */
export type ShownConnection<App = BetterApp> = Omit<Serialized<WebhookConnection>, "source"> & {
  /** The name of its source in the app's code. */
  source: ConnectableName<App>
}

/** Something that came in from a source, in a browser. */
export type ShownReceivedEvent<App = BetterApp> = Omit<Serialized<ReceivedEvent>, "source"> & {
  /** The name of its source in the app's code. */
  source: SourceName<App>
}

/** Something that came in, with what was sent. */
export type ShownReceivedEventWithPayload<App = BetterApp> = ShownReceivedEvent<App> &
  Pick<Serialized<ReceivedEventWithPayload>, "payload">

/** Something that was just sent, and how that went. */
export type Sent<App = BetterApp> = { delivery: ShownDelivery<App>; attempt: Serialized<WebhookAttempt> }

type Page = { cursor: string | null }

/** What each call answers. */
type Outputs<App> = {
  list: Page & { destinations: ShownDestination<App>[] }
  get: { destination: ShownDestination<App> }
  listSecrets: { secrets: Serialized<WebhookSecret>[] }
  getSecret: { secret: Serialized<WebhookSecret> }
  listDeliveries: Page & { deliveries: ShownDelivery<App>[] }
  listSubjectDeliveries: Page & { deliveries: ShownDelivery<App>[] }
  getDelivery: { delivery: ShownDeliveryWithPayload<App> }
  listAttempts: Page & { attempts: Serialized<WebhookAttempt>[] }
  getAttempt: { attempt: Serialized<WebhookAttempt> }
  listEventTypes: { eventTypes: (Omit<OfferedEventType, "type"> & { type: EventName<App> })[] }
  getEventType: { eventType: ShownEventType<App> }
  listQueueTypes: { queueTypes: ShownQueueType<App>[] }
  getQueueType: { queueType: ShownQueueType<App> }
  listSources: { sources: ShownSource<App>[] }
  getSource: { source: ShownSource<App> }
  listSourceEvents: Page & { receivedEvents: ShownReceivedEvent<App>[] }
  listConnections: Page & { connections: ShownConnection<App>[] }
  getConnection: { connection: ShownConnection<App> }
  listConnectionSecrets: { secrets: Serialized<WebhookConnectionSecret>[] }
  getConnectionSecret: { secret: Serialized<WebhookConnectionSecret> }
  listConnectionEvents: Page & { receivedEvents: ShownReceivedEvent<App>[] }
  getReceivedEvent: { receivedEvent: ShownReceivedEventWithPayload<App> }
  create: {
    destination: ShownDestination<App>
    /** Null for a queue, which isn't sent a signature. An app without `queues` always gets one. */
    secret: Serialized<NewWebhookSecret> | ([QueueOf<App>] extends [never] ? never : null)
  }
  update: { destination: ShownDestination<App> }
  remove: undefined
  rotateSecret: { secret: Serialized<NewWebhookSecret> }
  removeSecret: undefined
  createConnection: {
    connection: ShownConnection<App>
    /** Null while there's none, since the sender still has to show it. */
    secret: Serialized<NewWebhookConnectionSecret> | null
  }
  updateConnection: { connection: ShownConnection<App> }
  removeConnection: undefined
  addConnectionSecret: { secret: Serialized<NewWebhookConnectionSecret> }
  removeConnectionSecret: undefined
  sendTest: Sent<App>
  resend: Sent<App>
  updateReceivedEvent: { receivedEvent: ShownReceivedEvent<App> }
}

/** An input without some of its fields. One that can have several forms keeps each of them. */
type Without<Input, Name extends string> = Input extends unknown ? Omit<Input, Name> : never

/** The calls whose input has the names of the app's events in it. */
type NarrowedInputs<App> = {
  getEventType: { type: EventName<App> }
  create: Without<SentInput<App, "create">, "events" | "orgId" | "allOrgs"> & {
    /** The events to send, by name, or `["*"]` for all of them. */
    events: readonly ChosenEvent<App>[]
  }
  update: Omit<SentInput<App, "update">, "events"> & {
    /** The events to send from now on. They replace all that it had. */
    events?: readonly ChosenEvent<App>[] | undefined
  }
  sendTest: Omit<SentInput<App, "sendTest">, "type"> & {
    /** An event that has an example, which is what's sent. Without one it's `webhook.test`, with empty data. */
    type?: EventName<App> | undefined
  }
}

/** What a call takes in a browser. The store asks for the pages of a list, each with `limit` rows. */
export type InputOf<App, Name extends CallName> = Name extends keyof NarrowedInputs<App>
  ? NarrowedInputs<App>[Name]
  : Without<SentInput<App, Name>, "cursor" | "orgId" | "allOrgs">

/** What a call answers in a browser. */
export type OutputOf<App, Name extends CallName> = Outputs<App>[Name]

const reads = [
  "list",
  "get",
  "listSecrets",
  "getSecret",
  "listDeliveries",
  "listSubjectDeliveries",
  "getDelivery",
  "listAttempts",
  "getAttempt",
  "listEventTypes",
  "getEventType",
  "listQueueTypes",
  "getQueueType",
  "listSources",
  "getSource",
  "listSourceEvents",
  "listConnections",
  "getConnection",
  "listConnectionSecrets",
  "getConnectionSecret",
  "listConnectionEvents",
  "getReceivedEvent"
] as const satisfies readonly CallName[]

/** The calls that only read. The store has their answers. */
export type ReadName = (typeof reads)[number]

/** The lists that come a page at a time. */
export type PagedName =
  | "list"
  | "listDeliveries"
  | "listSubjectDeliveries"
  | "listAttempts"
  | "listSourceEvents"
  | "listConnections"
  | "listConnectionEvents"

/** The calls that change something, or send something. */
export type WriteName = Exclude<CallName, ReadName>

/** One read, as the store has it. */
export type Read<Answer = unknown> = {
  /** `ready` once there's something to show, also while it loads again. */
  state: "loading" | "ready" | "error"
  /** The latest answer. A list has every page that was loaded. It stays when loading it again fails. */
  data: Answer | null
  /** Why it last failed. */
  error: Error | null
  isLoading: boolean
  /** Whether something may have changed since. */
  isStale: boolean
}

export type WebhooksState = {
  /** By `readKey`. */
  reads: Readonly<Record<string, Read>>
  /**
   * What's being changed, sent or handled now, as the ids of destinations, connections, secrets, deliveries and received
   * events.
   */
  pending: readonly string[]
  /** Goes up with each `reset()`, when someone else signs in. */
  person: number
}

export type WebhooksClient<App = BetterApp> = {
  store: Store<WebhooksState>
  /** What the store has of a read, or `undefined` before it's first asked for. */
  find<Name extends ReadName>(name: Name, input: InputOf<App, Name>): Read<OutputOf<App, Name>> | undefined
  /** Loads something into the store. A list that's longer than a page keeps its length. Any error is in the store. */
  load<Name extends ReadName>(name: Name, input: InputOf<App, Name>): Promise<void>
  /** Adds the next page to a list. Any error is in the store. */
  loadMore<Name extends PagedName>(name: Name, input: InputOf<App, Name>): Promise<void>
  /**
   * Keeps something current while it's on screen: loads it now unless the store has it, and again after each change.
   * Returns a function that says it's gone.
   */
  show<Name extends ReadName>(name: Name, input: InputOf<App, Name>): () => void
  /**
   * Makes a change, then loads again whatever is on screen. The same change twice at once is made once. A new secret is
   * only in the answer. The store never has it.
   */
  write<Name extends WriteName>(name: Name, input: InputOf<App, Name>): Promise<OutputOf<App, Name>>
  /** Loads again whatever is on screen, such as every 10 seconds on a page that shows deliveries arrive. */
  refresh(): void
  /** Forgets everything, such as when someone signs out. Calls on their way fail with `ABORTED`. */
  reset(): void
}

/** Where the store has a read. The order of the input's fields doesn't matter. */
export function readKey(name: ReadName, input: object): string {
  const fields = Object.entries(input).filter(([, value]) => value !== undefined)
  return JSON.stringify([name, Object.fromEntries(fields.sort(([a], [b]) => (a < b ? -1 : 1)))])
}

type Answer = Record<string, unknown>
type Row = { id: string }

const pagedRows: Partial<Record<ReadName, string>> = {
  list: "destinations",
  listDeliveries: "deliveries",
  listSubjectDeliveries: "deliveries",
  listAttempts: "attempts",
  listSourceEvents: "receivedEvents",
  listConnections: "connections",
  listConnectionEvents: "receivedEvents"
} satisfies Record<PagedName, string>

/** What a read shows once a change has answered, until it's loaded again. */
function follow(data: Answer, changed: Answer): Answer {
  const next = { ...data }
  for (const [one, many] of [
    ["destination", "destinations"],
    ["connection", "connections"],
    ["delivery", "deliveries"],
    ["receivedEvent", "receivedEvents"]
  ] as const) {
    const record = changed[one] as Row | undefined
    if (!record) {
      continue
    }
    const shown = data[one] as Row | undefined
    if (shown?.id === record.id) {
      // Only reading one by itself gives its payload, and that never changes.
      next[one] = { ...shown, ...record }
    }
    const rows = data[many] as Row[] | undefined
    if (rows) {
      next[many] = rows.map((row) => (row.id === record.id ? record : row))
    }
  }
  return next
}

/** What a read shows once some things were removed. */
const without = (data: Answer, removed: ReadonlySet<unknown>): Answer =>
  Object.fromEntries(
    Object.entries(data).map(([name, value]) => [
      name,
      Array.isArray(value) ? (value as Partial<Row>[]).filter(({ id }) => !removed.has(id)) : value
    ])
  )

/** The ids of the deliveries to a destination, among those that a read has. They go with it. */
function deliveriesTo(destinationId: string, data: Answer | null): string[] {
  const { delivery, deliveries = [] } = (data ?? {}) as { delivery?: WebhookDelivery; deliveries?: WebhookDelivery[] }
  return [...(delivery ? [delivery] : []), ...deliveries]
    .filter((each) => each.destinationId === destinationId)
    .map(({ id }) => id)
}

const missing: Read = { state: "loading", data: null, error: null, isLoading: false, isStale: true }

/** A read of something that was removed here. It's what the server would say, so nobody has to ask. */
const gone: Read = {
  state: "error",
  data: null,
  error: new BetterAppsClientError("NOT_FOUND", "It was removed.", { status: 404 }),
  isLoading: false,
  isStale: false
}

const refusals: readonly string[] = ["UNAUTHENTICATED", "FORBIDDEN", "NOT_FOUND"]

/** Whether the server said they can't see it, rather than failing to answer. */
const isRefusal = (error: unknown) => error instanceof BetterAppsClientError && refusals.includes(error.code)

const toError = (error: unknown) => (error instanceof Error ? error : new Error(String(error)))

/** What a change is about, for `pending`. Something new has no id yet, so it goes by the name of its call. */
function idsOf(name: WriteName, input: Answer): string[] {
  const { destinationId, connectionId, secretId, deliveryId, receivedEventId } = input
  const ids = [destinationId, connectionId, secretId, deliveryId, receivedEventId].filter(
    (id) => typeof id === "string"
  )
  return ids.length > 0 ? ids : [name]
}

/** The calls that remove something, each with the field that has its id. */
const removals: Partial<Record<WriteName, string>> = {
  remove: "destinationId",
  removeSecret: "secretId",
  removeConnection: "connectionId",
  removeConnectionSecret: "secretId"
}

function createClientFor(api: Record<CallName, (input: unknown, options: CallOptions) => Promise<unknown>>) {
  const store = createStore<WebhooksState>({ reads: {}, pending: [], person: 0 })
  /** Cancelled by a reset, so a call that waits for its headers never goes out as the next person. */
  let calls = new AbortController()
  /** The latest call for each read. The answer of any other is out of date. */
  const latest = new Map<string, Promise<void>>()
  const shown = new Map<string, number>()
  /** The ids of what was removed here. */
  const removedIds = new Set<unknown>()
  const writes = new Map<string, Promise<Answer | undefined>>()

  const readAt = (key: string) => store.getSnapshot().reads[key]
  const put = (key: string, change: Partial<Read>) =>
    store.setState((state) => ({
      ...state,
      reads: { ...state.reads, [key]: { ...(state.reads[key] ?? missing), ...change } }
    }))

  const send = async (name: CallName, input: Answer) => (await api[name](input, { signal: calls.signal })) as Answer

  /** Reads one page of a list after another, until it has as many as were there before, or only the next page. */
  async function readPages(name: ReadName, rows: string, asked: Answer, held: Answer | null, isMore: boolean) {
    const { limit: size = pageSize, ...input } = asked as Answer & { limit?: number }
    const before = (held?.[rows] ?? []) as Row[]
    const found: Row[] = isMore ? [...before] : []
    const wanted = isMore ? before.length + 1 : Math.max(before.length, size)
    let cursor = isMore ? held?.cursor : undefined
    do {
      const limit = Math.min(largestPage, Math.max(size, wanted - found.length))
      const page = await send(name, { ...input, ...(limit !== pageSize && { limit }), ...(cursor ? { cursor } : {}) })
      const has = new Set(found.map(({ id }) => id))
      found.push(...(page[rows] as Row[]).filter(({ id }) => !has.has(id)))
      cursor = page.cursor
    } while (cursor && found.length < wanted)
    return { [rows]: found, cursor }
  }

  async function loadKey(key: string, { isMore = false } = {}): Promise<void> {
    const [name, input] = JSON.parse(key) as [ReadName, Answer]
    const held = (readAt(key)?.data ?? null) as Answer | null
    const rows = pagedRows[name]
    put(key, { state: held ? "ready" : "loading", error: null, isLoading: true, isStale: false })
    const call: Promise<void> = (rows ? readPages(name, rows, input, held, isMore) : send(name, input)).then(
      (data) => settle({ state: "ready", data }),
      (error: unknown) => settle({ state: "error", error: toError(error), ...(isRefusal(error) ? { data: null } : {}) })
    )
    const settle = (change: Partial<Read>) => {
      if (latest.get(key) === call) {
        latest.delete(key)
        put(key, { ...change, isLoading: false })
      }
    }
    latest.set(key, call)
    await call
  }

  /** Whether a read is about something that was removed here. */
  const isGone = (key: string) => {
    const [, input] = JSON.parse(key) as [ReadName, Answer]
    return Object.values(input).some((value) => removedIds.has(value))
  }

  /** Loads it unless the store has it, or has asked for it. */
  const ensure = (key: string) => {
    if (isGone(key)) {
      put(key, gone)
      return
    }
    const read = readAt(key)
    if (!latest.has(key) && (!read || read.isStale)) {
      void loadKey(key)
    }
  }

  /** Says that anything may have changed, and drops the answers on their way. What's on screen loads again. */
  function outdate(change: (data: Answer) => Answer = (data) => data) {
    latest.clear()
    store.setState((state) => ({
      ...state,
      reads: Object.fromEntries(
        Object.entries(state.reads).map(([key, read]) => [
          key,
          { ...read, data: read.data && change(read.data as Answer), isLoading: false, isStale: true }
        ])
      )
    }))
    Array.from(shown.keys()).forEach(ensure)
  }

  async function makeChange(name: WriteName, input: Answer): Promise<Answer | undefined> {
    const removed = removals[name]
    if (removed !== undefined) {
      const { signal } = calls
      await untilRemoved(send(name, input))
      // After a reset, it's someone else who looks.
      if (!signal.aborted) {
        const id = input[removed] as string
        const { reads: held } = store.getSnapshot()
        const deliveryIds =
          name === "remove" ? Object.values(held).flatMap(({ data }) => deliveriesTo(id, data as Answer | null)) : []
        ;[id, ...deliveryIds].forEach((each) => removedIds.add(each))
        outdate((data) => without(data, removedIds))
      }
      return undefined
    }
    const answer = await send(name, input)
    outdate((data) => follow(data, answer))
    return answer
  }

  async function sendWrite(name: WriteName, input: Answer, key: string): Promise<Answer | undefined> {
    const { signal } = calls
    const ids = idsOf(name, input)
    const setPending = (change: (pending: readonly string[]) => readonly string[]) =>
      store.setState((state) => ({ ...state, pending: change(state.pending) }))
    setPending((pending) => [...pending, ...ids])
    try {
      return await makeChange(name, input)
    } catch (error) {
      // It was often refused because what's on screen is out of date, such as when someone else removed it.
      if (!signal.aborted && !(error instanceof BetterAppsClientError && error.code === "INVALID_INPUT")) {
        outdate()
      }
      throw error
    } finally {
      if (!signal.aborted) {
        writes.delete(key)
        setPending((pending) => {
          const left = [...pending]
          ids.forEach((id) => left.splice(left.indexOf(id), 1))
          return left
        })
      }
    }
  }

  return {
    store,
    find: (name: ReadName, input: object) => readAt(readKey(name, input)),
    async load(name: ReadName, input: object) {
      const key = readKey(name, input)
      // One that's on its way is new enough, and starting over each time could keep a slow server from ever answering.
      // A change drops the answers on their way, so then there may be nothing yet.
      do {
        await (latest.get(key) ?? loadKey(key))
      } while (readAt(key)?.state === "loading" && !latest.has(key))
    },
    async loadMore(name: PagedName, input: object) {
      const key = readKey(name, input)
      if (!latest.has(key) && (readAt(key)?.data as Answer | null | undefined)?.cursor) {
        await loadKey(key, { isMore: true })
      }
    },
    show(name: ReadName, input: object) {
      const key = readKey(name, input)
      shown.set(key, (shown.get(key) ?? 0) + 1)
      ensure(key)
      return () => {
        const left = (shown.get(key) ?? 1) - 1
        if (left > 0) {
          shown.set(key, left)
          return
        }
        shown.delete(key)
        // Nothing keeps it current now. What shows it again in the same update takes it over as it is.
        queueMicrotask(() => {
          if (!shown.has(key) && readAt(key)) {
            put(key, { isStale: true })
          }
        })
      }
    },
    async write(name: WriteName, input: object) {
      const key = JSON.stringify([name, input])
      const going = writes.get(key) ?? sendWrite(name, input as Answer, key)
      writes.set(key, going)
      return going
    },
    refresh() {
      for (const key of shown.keys()) {
        if (!latest.has(key) && !isGone(key)) {
          void loadKey(key)
        }
      }
    },
    reset() {
      calls.abort()
      calls = new AbortController()
      latest.clear()
      writes.clear()
      removedIds.clear()
      store.setState(({ person }) => ({ reads: {}, pending: [], person: person + 1 }))
      Array.from(shown.keys()).forEach(ensure)
    }
  }
}

const clients = new WeakMap<object, WebhooksClient<never>>()

/**
 * The webhooks store of a Better Apps client. Each client has one, so asking again, as the hooks do, returns the same.
 * Pass `typeof app` as the client's type for the names of the app's own events.
 */
export function createWebhooksClient<App = BetterApp>(client: BetterAppsClient<App>): WebhooksClient<App> {
  let webhooks = clients.get(client)
  if (!webhooks) {
    // The store doesn't know the app's events. Its types do.
    webhooks = createClientFor((client as unknown as { webhooks: never }).webhooks) as never
    clients.set(client, webhooks)
  }
  return webhooks as unknown as WebhooksClient<App>
}
