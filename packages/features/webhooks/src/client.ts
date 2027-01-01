// The browser half of webhooks, for any framework: a store of what's been read, and the calls that change it. It
// imports nothing that only a server needs.
import type { BetterApp } from "better-apps"
import {
  BetterAppsClientError,
  createQueryStore,
  queryKey,
  type QueryData as Answer,
  type QueryRead as Read,
  type QueryState as WebhooksState,
  untilRemoved,
  type BetterAppsClient,
  type CallOptions,
  type Serialized,
  type Store
} from "better-apps/client"
import type { WebhookEventOf, WebhookEventType } from "./appTypes.js"
import type { WebhooksFeature } from "./feature.js"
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

export type { Read, WebhooksState }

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
  return queryKey(name, input)
}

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

const gone = new BetterAppsClientError("NOT_FOUND", "It was removed.", { status: 404 })
const hidden = new BetterAppsClientError("NOT_FOUND", "We couldn’t find this record.", { status: 404 })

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

/** A missing child, such as a secret, doesn't mean its parent is gone. */
function resourceKey(name: ReadName, input: Answer, missing: ReadName) {
  if ("destinationId" in input && missing !== "getSecret") {
    return queryKey("destination", { id: input.destinationId })
  }
  if ("connectionId" in input && missing !== "getConnectionSecret") {
    return queryKey("connection", { id: input.connectionId })
  }
  if ("deliveryId" in input && missing !== "getAttempt") {
    return queryKey("delivery", { id: input.deliveryId })
  }
  if (name === "listSourceEvents") {
    return queryKey(name, { source: input.source })
  }
  return readKey(name, input)
}

function createClientFor(api: Record<CallName, (input: unknown, options: CallOptions) => Promise<unknown>>) {
  const removedIds = new Set<unknown>()
  const send = async (name: CallName, input: Answer, signal: AbortSignal) =>
    (await api[name](input, { signal })) as Answer
  const { write, reset, invalidate, ...queries } = createQueryStore<ReadName, Answer | undefined>({
    read: send,
    accessKey(name, input, refusal) {
      if (refusal.status === 401) {
        return "session"
      }
      if (refusal.status === 404) {
        return resourceKey(name, input, refusal.name)
      }
      // Either permission allows browsing sources, so a refusal here rules out both.
      if (refusal.name === "listSources" || refusal.name === "getSource") {
        return "session"
      }
      // A payload can be visible through the source or through an organization's connection.
      if (name === "getReceivedEvent") {
        return refusal.name === "listSourceEvents" ? "sources" : "organization"
      }
      return name === "listSources" || name === "getSource" || name === "listSourceEvents" ? "sources" : "organization"
    },
    page(name) {
      const rows = pagedRows[name]
      return rows ? { rows } : undefined
    },
    errorFor(input, relatedStatus) {
      // The server hides individual records even when a list can say the caller lacks permission.
      if (
        relatedStatus === 403 &&
        ["destinationId", "connectionId", "deliveryId", "receivedEventId"].some((id) => id in input)
      ) {
        return hidden
      }
      return Object.values(input).some((value) => removedIds.has(value)) ? gone : undefined
    }
  })

  async function makeChange(name: WriteName, input: Answer, signal: AbortSignal): Promise<Answer | undefined> {
    const removed = removals[name]
    if (removed !== undefined) {
      await untilRemoved(send(name, input, signal))
      if (!signal.aborted) {
        const id = input[removed] as string
        const { reads: held } = queries.store.getSnapshot()
        const deliveryIds =
          name === "remove" ? Object.values(held).flatMap(({ data }) => deliveriesTo(id, data as Answer | null)) : []
        ;[id, ...deliveryIds].forEach((each) => removedIds.add(each))
        invalidate((data) => without(data, removedIds))
      }
      return undefined
    }
    const answer = await send(name, input, signal)
    if (!signal.aborted) {
      invalidate((data) => follow(data, answer))
    }
    return answer
  }

  return {
    ...queries,
    write(name: WriteName, input: Answer) {
      return write(JSON.stringify([name, input]), idsOf(name, input), (signal) => makeChange(name, input, signal))
    },
    reset() {
      removedIds.clear()
      reset()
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
