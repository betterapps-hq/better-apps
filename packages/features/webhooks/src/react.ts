// React hooks over the webhooks store, with no UI: apps bring their own forms, lists and buttons.
import { useBetterApps, useStore } from "@better-apps/react"
import type { BetterApp } from "better-apps"
import { BetterAppsClientError, type Serialized } from "better-apps/client"
import { useCallback, useEffect, useMemo, useState } from "react"
import {
  createWebhooksClient,
  readKey,
  type ConnectableName,
  type EventName,
  type InputOf,
  type OutputOf,
  type PagedName,
  type Read,
  type ReadName,
  type Sent,
  type ShownConnection,
  type ShownDelivery,
  type ShownDeliveryWithPayload,
  type ShownDestination,
  type ShownEventType,
  type ShownReceivedEvent,
  type ShownReceivedEventWithPayload,
  type WebhooksClient,
  type WriteName
} from "./client.js"
import type {
  NewWebhookConnectionSecret,
  NewWebhookSecret,
  WebhookAttempt,
  WebhookConnectionSecret,
  WebhookSecret
} from "./records.js"

/** Where a read stands. */
export type ReadResult = {
  /**
   * `ready` once there's something to show, also while it loads again. `idle` when the hook was given `null`. After an
   * `error`, what was there stays, unless they can't see it any more.
   */
  state: "idle" | "loading" | "ready" | "error"
  /** Why it last failed. */
  error: Error | null
  /** Whether something newer is loading behind what's on screen. */
  isRefreshing: boolean
  /** Loads it again. A failure is in `error`. */
  refresh(): Promise<void>
}

/** A list that comes a page at a time. */
export type PagedResult = ReadResult & {
  hasMore: boolean
  /** Adds the next page. A failure is in `error`. */
  loadMore(): Promise<void>
}

/** Where the hook's own changes stand. Each one returns what changed, or `null` when it was refused. */
export type WriteResult = {
  /** Why the latest was refused, until the next one. */
  writeError: Error | null
  /** Whether a change is on its way. In a list, an id says it for one of them. */
  isPending(id?: string): boolean
}

/** Something from a list, or only its `id`. */
type Listed = { id: string }

/** What to change about a destination. What's left out stays as it is. */
export type DestinationChanges<App = BetterApp> = Omit<InputOf<App, "update">, "destinationId">

/** What to change about a connection. */
export type ConnectionChanges = {
  /** `null` removes it. */
  description: string | null
}

/** Which part of a log to read: that of a source with all its connections, or that of one connection. */
export type ReceivedEventsFilter<App = BetterApp> =
  | (InputOf<App, "listSourceEvents"> & { connectionId?: undefined })
  | (InputOf<App, "listConnectionEvents"> & { source?: undefined })

/** Which part of a log to read: that of one destination, what was sent about one record everywhere, or both. */
export type DeliveriesFilter<App = BetterApp> =
  | InputOf<App, "listDeliveries">
  | (InputOf<App, "listSubjectDeliveries"> & { destinationId?: undefined })

export type WebhookHooks<App = BetterApp> = {
  /** The destinations of the organization that the caller is acting in, the oldest first. */
  useWebhookDestinations(filter?: InputOf<App, "list"> | null): PagedResult &
    WriteResult & {
      destinations: ShownDestination<App>[]
      /** Whether the caller can manage them. `null` until that's known. */
      canManage: boolean | null
      /** Adds one. Its secret is only in the answer, so show it right away. */
      create(input: InputOf<App, "create">): Promise<OutputOf<App, "create"> | null>
      update(destination: Listed, changes: DestinationChanges<App>): Promise<ShownDestination<App> | null>
      /** Returns whether it's gone. */
      remove(destination: Listed): Promise<boolean>
    }
  /** One destination, with its secrets. */
  useWebhookDestination(destinationId: string | null): ReadResult &
    WriteResult & {
      destination: ShownDestination<App> | null
      /** When each was made and until when it counts. The secrets themselves can't be read. */
      secrets: Serialized<WebhookSecret>[]
      update(changes: DestinationChanges<App>): Promise<ShownDestination<App> | null>
      /** Returns whether it's gone. */
      remove(): Promise<boolean>
      /** Makes a new secret. It's only in the answer, so show it right away. */
      rotateSecret(
        options?: Omit<InputOf<App, "rotateSecret">, "destinationId">
      ): Promise<Serialized<NewWebhookSecret> | null>
      /** Has an earlier secret count no longer. Returns whether it's gone. */
      removeSecret(secret: Listed): Promise<boolean>
      /** Sends an example of an event, or an empty one, and waits up to 15 seconds for the receiver. */
      sendTest(options?: Omit<InputOf<App, "sendTest">, "destinationId">): Promise<Sent<App> | null>
    }
  /** What was sent to a destination or about a record, and what still waits, the newest first. */
  useWebhookDeliveries(filter: DeliveriesFilter<App> | null): PagedResult &
    WriteResult & {
      deliveries: ShownDelivery<App>[]
      /** Sends one once more now, and waits up to 15 seconds for the receiver. */
      resend(delivery: Listed): Promise<Sent<App> | null>
    }
  /** One delivery with what's sent, and each time it was tried, the latest first. */
  useWebhookDelivery(deliveryId: string | null): PagedResult &
    WriteResult & {
      delivery: ShownDeliveryWithPayload<App> | null
      attempts: Serialized<WebhookAttempt>[]
      /** Sends it once more now, and waits up to 15 seconds for the receiver. */
      resend(): Promise<Sent<App> | null>
    }
  /** The events that a destination can choose. */
  useWebhookEventTypes(): ReadResult & { eventTypes: OutputOf<App, "listEventTypes">["eventTypes"] }
  /** The kinds of queue that a destination can be, each with what someone needs to know to let the app in. */
  useWebhookQueueTypes(): ReadResult & { queueTypes: OutputOf<App, "listQueueTypes">["queueTypes"] }
  /** One of them, with an example of what's sent. */
  useWebhookEventType<Type extends EventName<App>>(
    type: Type | null
  ): ReadResult & { eventType: ShownEventType<App, Type> | null }
  /** What the app gets webhooks from. Someone who manages only their organization's webhooks sees what they can connect. */
  useWebhookSources(): ReadResult & { sources: OutputOf<App, "listSources">["sources"] }
  /** The systems that the caller's organization connected, the oldest first. */
  useWebhookConnections(filter?: InputOf<App, "listConnections"> | null): PagedResult &
    WriteResult & {
      connections: ShownConnection<App>[]
      /** Whether the caller can manage them. `null` until that's known. */
      canManage: boolean | null
      /**
       * Connects one. A sender such as GitHub asks for a secret, and then it's in the answer. It's only there, so show it
       * right away.
       */
      create(
        input: Omit<InputOf<App, "createConnection">, "source"> & { source: ConnectableName<App> }
      ): Promise<OutputOf<App, "createConnection"> | null>
      update(connection: Listed, changes: ConnectionChanges): Promise<ShownConnection<App> | null>
      /** Returns whether it's gone. */
      remove(connection: Listed): Promise<boolean>
    }
  /** One connection, with its secrets. */
  useWebhookConnection(connectionId: string | null): ReadResult &
    WriteResult & {
      connection: ShownConnection<App> | null
      /** When each was added and until when it counts. The secrets themselves can't be read. */
      secrets: Serialized<WebhookConnectionSecret>[]
      update(changes: ConnectionChanges): Promise<ShownConnection<App> | null>
      /** Returns whether it's gone. */
      remove(): Promise<boolean>
      /** Adds the secret that the sender shows, or a new one for a sender that asks for it. It's only in the answer. */
      addSecret(
        options?: Omit<InputOf<App, "addConnectionSecret">, "connectionId">
      ): Promise<Serialized<NewWebhookConnectionSecret> | null>
      /** Has an earlier secret count no longer. Returns whether it's gone. */
      removeSecret(secret: Listed): Promise<boolean>
    }
  /** What came in from a source or a connection, the newest first. */
  useReceivedEvents(filter: ReceivedEventsFilter<App> | null): PagedResult &
    WriteResult & {
      receivedEvents: ShownReceivedEvent<App>[]
      /** Has the app handle one again now, and waits for how it goes. Its `error` says why it failed again. */
      handleAgain(receivedEvent: Listed): Promise<ShownReceivedEvent<App> | null>
    }
  /** Something that came in, with what was sent. */
  useReceivedEvent(receivedEventId: string | null): ReadResult &
    WriteResult & {
      receivedEvent: ShownReceivedEventWithPayload<App> | null
      /** Has the app handle it again now, and waits for how it goes. Its `error` says why it failed again. */
      handleAgain(): Promise<ShownReceivedEvent<App> | null>
    }
}

const useWebhooksClient = (): WebhooksClient => createWebhooksClient(useBetterApps())

const none: never[] = []

const inputIn = <Name extends ReadName>(key: string) => (JSON.parse(key) as [Name, InputOf<BetterApp, Name>])[1]

/** Keeps a read current while it's on screen. */
function useRead<Name extends ReadName>(name: Name, input: InputOf<BetterApp, Name> | null) {
  const webhooks = useWebhooksClient()
  const key = input === null ? null : readKey(name, input)
  const read = useStore(webhooks.store, ({ reads }) => (key === null ? undefined : reads[key])) as
    | Read<OutputOf<BetterApp, Name>>
    | undefined
  const person = useStore(webhooks.store, (state) => state.person)
  useEffect(() => (key === null ? undefined : webhooks.show(name, inputIn<Name>(key))), [webhooks, name, key])
  const refresh = useCallback(async () => {
    if (key !== null) {
      await webhooks.load(name, inputIn<Name>(key))
    }
  }, [webhooks, name, key])
  const data = read?.data ?? null
  const result: ReadResult = {
    state: key === null ? "idle" : (read?.state ?? "loading"),
    error: read?.error ?? null,
    isRefreshing: data !== null && (read?.isLoading === true || read?.isStale === true),
    refresh
  }
  /** `about` changes when a hook is about something else, or someone else. */
  return { webhooks, key, about: `${person}${key}`, data, result }
}

function usePages<Name extends PagedName>(name: Name, input: InputOf<BetterApp, Name> | null) {
  const { webhooks, key, data, result, about } = useRead(name, input)
  const loadMore = useCallback(async () => {
    if (key !== null) {
      await webhooks.loadMore(name, inputIn<Name>(key))
    }
  }, [webhooks, name, key])
  return { webhooks, about, data, result: { ...result, hasMore: Boolean(data?.cursor), loadMore } }
}

/** Where two reads stand that a page shows as one. */
function useTogether<Result extends ReadResult>(result: Result, other: ReadResult): Result {
  const { refresh: refreshOne } = result
  const { refresh: refreshOther } = other
  const refresh = useCallback(async () => {
    await Promise.all([refreshOne(), refreshOther()])
  }, [refreshOne, refreshOther])
  const states = [result.state, other.state]
  return {
    ...result,
    state: (["error", "loading"] as const).find((state) => states.includes(state)) ?? result.state,
    error: result.error ?? other.error,
    isRefreshing: result.isRefreshing || other.isRefreshing,
    refresh
  }
}

const hasCode = (error: unknown, code: string) => error instanceof BetterAppsClientError && error.code === code

/** Makes changes, and remembers why the latest was refused for as long as the hook is about the same thing. */
function useWrites(webhooks: WebhooksClient, about: string, ids: readonly string[]) {
  const [refused, setRefused] = useState<{ about: string; error: Error } | null>(null)
  const pending = useStore(webhooks.store, (state) => state.pending)
  const write = useCallback(
    async <Name extends WriteName>(name: Name, input: unknown): Promise<OutputOf<BetterApp, Name> | null> => {
      setRefused(null)
      try {
        return await webhooks.write(name, input as InputOf<BetterApp, Name>)
      } catch (error) {
        setRefused({ about, error: error instanceof Error ? error : new Error(String(error)) })
        return null
      }
    },
    [webhooks, about]
  )
  const joined = ids.join("\n")
  const isPending = useCallback(
    (id?: string) =>
      id === undefined ? joined.split("\n").some((own) => pending.includes(own)) : pending.includes(id),
    [pending, joined]
  )
  return { write, writes: { writeError: refused?.about === about ? refused.error : null, isPending } }
}

/** Whether they can manage what a list has is an answer too, so a page needn't treat a refusal as an error. */
function withCanManage<Result extends ReadResult>(data: object | null, result: Result) {
  return hasCode(result.error, "FORBIDDEN")
    ? { ...result, canManage: false, state: "ready" as const, error: null }
    : { ...result, canManage: data && true }
}

function useWebhookDestinations(filter: InputOf<BetterApp, "list"> | null = {}) {
  const { webhooks, about, data, result } = usePages("list", filter)
  const destinations = data?.destinations ?? none
  const { write, writes } = useWrites(
    webhooks,
    about,
    useMemo(() => ["create", ...destinations.map(({ id }) => id)], [destinations])
  )
  const changes = useMemo(
    () => ({
      create: async (input: InputOf<BetterApp, "create">) => write("create", input),
      update: async ({ id }: Listed, input: DestinationChanges) =>
        (await write("update", { ...input, destinationId: id }))?.destination ?? null,
      remove: async ({ id }: Listed) => (await write("remove", { destinationId: id })) !== null
    }),
    [write]
  )
  return { destinations, ...withCanManage(data, result), ...changes, ...writes }
}

function useWebhookDestination(destinationId: string | null) {
  const about = destinationId === null ? null : { destinationId }
  const destination = useRead("get", about)
  const secrets = useRead("listSecrets", about)
  const result = useTogether(destination.result, secrets.result)
  const { write, writes } = useWrites(
    destination.webhooks,
    destination.about,
    useMemo(() => (destinationId === null ? none : [destinationId]), [destinationId])
  )
  const changes = useMemo(
    () => ({
      update: async (input: DestinationChanges) =>
        (await write("update", { ...input, destinationId }))?.destination ?? null,
      remove: async () => (await write("remove", { destinationId })) !== null,
      rotateSecret: async (options: { keepPreviousHours?: number | undefined } = {}) =>
        (await write("rotateSecret", { ...options, destinationId }))?.secret ?? null,
      removeSecret: async ({ id }: Listed) => (await write("removeSecret", { destinationId, secretId: id })) !== null,
      sendTest: async ({ type }: { type?: string | undefined } = {}) => write("sendTest", { destinationId, type })
    }),
    [write, destinationId]
  )
  return {
    destination: destination.data?.destination ?? null,
    secrets: secrets.data?.secrets ?? none,
    ...result,
    ...changes,
    ...writes
  }
}

function useWebhookDeliveries(filter: DeliveriesFilter | null) {
  const { webhooks, about, data, result } = usePages(
    filter?.destinationId === undefined ? "listSubjectDeliveries" : "listDeliveries",
    filter as InputOf<BetterApp, "listDeliveries"> | InputOf<BetterApp, "listSubjectDeliveries"> | null
  )
  const deliveries = data?.deliveries ?? none
  const { write, writes } = useWrites(
    webhooks,
    about,
    useMemo(() => deliveries.map(({ id }) => id), [deliveries])
  )
  const resend = useCallback(async ({ id }: Listed) => write("resend", { deliveryId: id }), [write])
  return { deliveries, ...result, resend, ...writes }
}

function useWebhookDelivery(deliveryId: string | null) {
  const about = deliveryId === null ? null : { deliveryId }
  const delivery = useRead("getDelivery", about)
  const attempts = usePages("listAttempts", about)
  const result = useTogether(attempts.result, delivery.result)
  const { write, writes } = useWrites(
    delivery.webhooks,
    delivery.about,
    useMemo(() => (deliveryId === null ? none : [deliveryId]), [deliveryId])
  )
  const resend = useCallback(async () => write("resend", { deliveryId }), [write, deliveryId])
  return {
    delivery: delivery.data?.delivery ?? null,
    attempts: attempts.data?.attempts ?? none,
    ...result,
    resend,
    ...writes
  }
}

const everything = {}

function useWebhookEventTypes() {
  const { data, result } = useRead("listEventTypes", everything)
  return { eventTypes: data?.eventTypes ?? none, ...result }
}

function useWebhookQueueTypes() {
  const { data, result } = useRead("listQueueTypes", everything)
  return { queueTypes: data?.queueTypes ?? none, ...result }
}

function useWebhookEventType(type: string | null) {
  const { data, result } = useRead("getEventType", type === null ? null : { type })
  return { eventType: data?.eventType ?? null, ...result }
}

function useWebhookSources() {
  const { data, result } = useRead("listSources", everything)
  return { sources: data?.sources ?? none, ...result }
}

function useWebhookConnections(filter: InputOf<BetterApp, "listConnections"> | null = {}) {
  const { webhooks, about, data, result } = usePages("listConnections", filter)
  const connections = data?.connections ?? none
  const { write, writes } = useWrites(
    webhooks,
    about,
    useMemo(() => ["createConnection", ...connections.map(({ id }) => id)], [connections])
  )
  const changes = useMemo(
    () => ({
      create: async (input: InputOf<BetterApp, "createConnection">) => write("createConnection", input),
      update: async ({ id }: Listed, { description }: ConnectionChanges) =>
        (await write("updateConnection", { connectionId: id, description }))?.connection ?? null,
      remove: async ({ id }: Listed) => (await write("removeConnection", { connectionId: id })) !== null
    }),
    [write]
  )
  return { connections, ...withCanManage(data, result), ...changes, ...writes }
}

function useWebhookConnection(connectionId: string | null) {
  const about = connectionId === null ? null : { connectionId }
  const connection = useRead("getConnection", about)
  const secrets = useRead("listConnectionSecrets", about)
  const result = useTogether(connection.result, secrets.result)
  const { write, writes } = useWrites(
    connection.webhooks,
    connection.about,
    useMemo(() => (connectionId === null ? none : [connectionId]), [connectionId])
  )
  const changes = useMemo(
    () => ({
      update: async ({ description }: ConnectionChanges) =>
        (await write("updateConnection", { connectionId, description }))?.connection ?? null,
      remove: async () => (await write("removeConnection", { connectionId })) !== null,
      addSecret: async (options: Omit<InputOf<BetterApp, "addConnectionSecret">, "connectionId"> = {}) =>
        (await write("addConnectionSecret", { ...options, connectionId }))?.secret ?? null,
      removeSecret: async ({ id }: Listed) =>
        (await write("removeConnectionSecret", { connectionId, secretId: id })) !== null
    }),
    [write, connectionId]
  )
  return {
    connection: connection.data?.connection ?? null,
    secrets: secrets.data?.secrets ?? none,
    ...result,
    ...changes,
    ...writes
  }
}

function useReceivedEvents(filter: ReceivedEventsFilter | null) {
  const isOfConnection = filter?.connectionId !== undefined
  const { webhooks, about, data, result } = usePages(
    isOfConnection ? "listConnectionEvents" : "listSourceEvents",
    filter as InputOf<BetterApp, "listConnectionEvents"> | InputOf<BetterApp, "listSourceEvents"> | null
  )
  const receivedEvents = data?.receivedEvents ?? none
  const { write, writes } = useWrites(
    webhooks,
    about,
    useMemo(() => receivedEvents.map(({ id }) => id), [receivedEvents])
  )
  const handleAgain = useCallback(
    async ({ id }: Listed) =>
      (await write("updateReceivedEvent", { receivedEventId: id, status: "pending" }))?.receivedEvent ?? null,
    [write]
  )
  return { receivedEvents, ...result, handleAgain, ...writes }
}

function useReceivedEvent(receivedEventId: string | null) {
  const { webhooks, about, data, result } = useRead(
    "getReceivedEvent",
    receivedEventId === null ? null : { receivedEventId }
  )
  const { write, writes } = useWrites(
    webhooks,
    about,
    useMemo(() => (receivedEventId === null ? none : [receivedEventId]), [receivedEventId])
  )
  const handleAgain = useCallback(
    async () => (await write("updateReceivedEvent", { receivedEventId, status: "pending" }))?.receivedEvent ?? null,
    [write, receivedEventId]
  )
  return { receivedEvent: data?.receivedEvent ?? null, ...result, handleAgain, ...writes }
}

const hooks: WebhookHooks = {
  useWebhookDestinations,
  useWebhookDestination,
  useWebhookDeliveries,
  useWebhookDelivery,
  useWebhookEventTypes,
  useWebhookQueueTypes,
  useWebhookEventType: useWebhookEventType as WebhookHooks["useWebhookEventType"],
  useWebhookSources,
  useWebhookConnections,
  useWebhookConnection,
  useReceivedEvents,
  useReceivedEvent
}

/**
 * Makes the hooks for an app's webhooks. Call it once, outside any component, with `typeof app` for the names of the
 * app's own events, and export what it returns:
 *
 * `export const { useWebhookDestinations, useWebhookDeliveries } = createWebhookHooks<typeof app>()`
 *
 * Only the type comes from the app, so nothing from its configuration reaches the page.
 */
export function createWebhookHooks<App = BetterApp>(): WebhookHooks<App> {
  return hooks as unknown as WebhookHooks<App>
}
