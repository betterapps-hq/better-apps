// What each call takes and answers, typed by the app's own schema.
import type { SubjectRef } from "better-apps"
import type { MaybeSchema, MetadataFilter, MetadataInput, MetadataOf } from "./data.js"
import type { SourceDefinitions } from "./defineSource.js"
import type { QueueAdapters, QueueIn, QueueInputIn, QueueTypeIn, WebhookQueue } from "./queueAdapter.js"
import type {
  DeliveryStatus,
  DestinationStatus,
  EventTypeExample,
  NewWebhookConnectionSecret,
  NewWebhookSecret,
  OfferedEventType,
  ReceivedEvent,
  ReceivedEventStatus,
  ReceivedEventWithPayload,
  WebhookAttempt,
  WebhookConnection,
  WebhookConnectionSecret,
  WebhookDelivery,
  WebhookDeliveryWithPayload,
  WebhookDestinationWithCounts,
  WebhookSecret,
  WebhookSource
} from "./records.js"

/** Whose destinations a call is about. Only the app's own server code can say so. */
export type WhoseInput = {
  /**
   * Only for server code, for an organization that nobody is acting in, such as when a job sets it up. It's `null` in an
   * app without organizations.
   */
  orgId?: string | null | undefined
  /** Only for server code: the destinations that hear from every organization. */
  allOrgs?: boolean | undefined
}

/** Which page of a list to return. */
export type PageInput = {
  /** Whether the oldest come first, which is `asc`, or the newest, which is `desc`. */
  direction?: "asc" | "desc" | undefined
  /** Where the page before this one ended. */
  cursor?: string | undefined
  /** How many to return, up to 100. It's 50 unless it says otherwise. */
  limit?: number | undefined
}

/** Which destinations to list. The oldest come first unless `direction` says otherwise. */
export type ListDestinationsInput<Filter = Readonly<Record<string, unknown>>> = WhoseInput &
  PageInput & {
    /** Only those with one of these statuses. */
    status?: readonly DestinationStatus[] | undefined
    /** Only those with these values in the app's own data. A list finds any of its values. */
    metadata?: Filter | undefined
  }

/** Where the events of a new destination go: to an address, or to a queue in an app that offers some. */
export type WebhookTargetInput<Queue> =
  | {
      /** An address that starts with `https://` and that anyone on the internet can reach. */
      url: string
      queue?: undefined
    }
  | ([Queue] extends [never]
      ? never
      : {
          /** What its kind of queue asks for, with its `type`. The token is stored encrypted, and never shown again. */
          queue: Queue
          url?: undefined
        })

/** A destination to add. */
export type CreateDestinationInput<
  Metadata = { metadata?: Record<string, unknown> | undefined },
  Queue = { type: string } & Record<string, unknown>
> = WebhookTargetInput<Queue> &
  WhoseInput & {
    /** The events to send, by their names from `listEventTypes`, or `["*"]` for all of them. */
    events: readonly string[]
    description?: string | undefined
  } & Metadata

/** The destination a call is about. */
export type DestinationRef = { destinationId: string }

/** What to change about a destination. What's left out stays as it is. */
export type UpdateDestinationInput<
  Metadata = Record<string, unknown>,
  Queue = { type: string } & Record<string, unknown>
> = DestinationRef & {
  /** A new address. What waits goes there, with all its tries ahead of it. A queue has none. */
  url?: string | undefined
  /**
   * Replaces all of the queue, for a destination that is one. What waits goes there, with all its tries ahead of it. It
   * stays the same when this is what was shown, without a token.
   */
  queue?: ([Queue] extends [never] ? never : Queue) | undefined
  /** The events to send from now on. They replace all that it had. */
  events?: readonly string[] | undefined
  /** `null` removes it. */
  description?: string | null | undefined
  /** The app's own data. It replaces all that was there. */
  metadata?: Metadata | undefined
  /**
   * `paused` keeps events waiting, `disabled` leaves them out and gives up on what waits, and `enabled` sends them, and
   * what waits right away.
   */
  status?: DestinationStatus | undefined
}

/** Which destination gets a new secret. */
export type RotateSecretInput = DestinationRef & {
  /** The longest that any earlier secret still counts, from 0 to 168 hours. It's 24 unless it says otherwise. */
  keepPreviousHours?: number | undefined
}

/** One secret of a destination. */
export type SecretRef = DestinationRef & { secretId: string }

/** Which part of what was sent to list. The newest come first unless `direction` says otherwise. */
type DeliveriesInput = PageInput & {
  /** Only those with one of these statuses. */
  status?: readonly DeliveryStatus[] | undefined
  /** Only those from this moment on. */
  from?: Date | string | undefined
  /** Only those before this moment. */
  to?: Date | string | undefined
}

/** Which of a destination's deliveries to list, all of them or only those about one record. */
export type ListDeliveriesInput = DestinationRef &
  DeliveriesInput &
  (SubjectRef | { subjectType?: undefined; subjectId?: undefined })

/** Which of the deliveries about one record to list. They're those to every destination of the organization. */
export type ListSubjectDeliveriesInput = SubjectRef & DeliveriesInput & WhoseInput

/** What to try a destination out with. */
export type SendTestInput = DestinationRef & {
  /** An event that has an example, which is what's sent. Without one it's `webhook.test`, with empty data. */
  type?: string | undefined
}

/** The delivery a call is about. */
export type DeliveryRef = { deliveryId: string }

/** Which of a delivery's attempts to list. The newest come first unless `direction` says otherwise. */
export type ListAttemptsInput = DeliveryRef & PageInput

/** One attempt of a delivery. */
export type AttemptRef = DeliveryRef & { attemptId: string }

/** Whose queues the kinds are for. Only the app's own server code can say so. */
export type ListQueueTypesInput = Pick<WhoseInput, "orgId">

/** One of the kinds of queue that the app offers, such as `cloudflareQueues`. */
export type QueueTypeRef<Type extends string = string> = Pick<WhoseInput, "orgId"> & { type: Type }

/** One of the app's sources, by its name in the code. */
export type SourceRef<Name extends string = string> = { source: Name }

/** Which part of what came in to list. The newest come first unless `direction` says otherwise. */
type ReceivedEventsInput = PageInput & {
  /** Only those with one of these statuses. */
  status?: readonly ReceivedEventStatus[] | undefined
  /** Only those from this moment on. */
  from?: Date | string | undefined
  /** Only those before this moment. */
  to?: Date | string | undefined
}

/** Which of the things that came in from a source to list, with those of all its connections. */
export type ListSourceEventsInput<Name extends string = string> = SourceRef<Name> & ReceivedEventsInput

/** Which connections to list. The oldest come first unless `direction` says otherwise. */
export type ListConnectionsInput = Pick<WhoseInput, "orgId"> & PageInput

/** A system to connect. */
export type CreateConnectionInput<Name extends string = string> = Pick<WhoseInput, "orgId"> & {
  /** What kind it is: the name of a source that customers can connect. */
  source: Name
  description?: string | undefined
  /** What the sender signs with, when it shows that. Without one, the connection refuses everything until it has one. */
  secret?: string | undefined
}

/** The connection a call is about. */
export type ConnectionRef = { connectionId: string }

/** What to change about a connection. */
export type UpdateConnectionInput = ConnectionRef & {
  /** `null` removes it. */
  description: string | null
}

/** A new secret for a connection. */
export type AddConnectionSecretInput = ConnectionRef & {
  /** What the sender shows. It can be left out for a sender that asks for one, and then webhooks makes it. */
  secret?: string | undefined
  /** The longest that any earlier secret still counts, from 0 to 168 hours. It's 24 unless it says otherwise. */
  keepPreviousHours?: number | undefined
}

/** One secret of a connection. */
export type ConnectionSecretRef = ConnectionRef & { secretId: string }

/** Which of the things that came in from a connection to list. */
export type ListConnectionEventsInput = ConnectionRef & ReceivedEventsInput

/** The received event a call is about. */
export type ReceivedEventRef = { receivedEventId: string }

/** Something that came in, to handle again. */
export type UpdateReceivedEventInput = ReceivedEventRef & {
  /** It's handled right away, with all its tries ahead of it. */
  status: "pending"
}

/** Something that one of the app's own sources would have sent, or a customer's connection. */
export type ReceiveInput<Name extends string = string> = (
  | (SourceRef<Name> & { connectionId?: undefined })
  | (ConnectionRef & { source?: undefined })
) & {
  /** The sender's own id for it, so it isn't handled twice when the sender does send it. */
  id: string
  /** The sender's own name for what happened. */
  type: string
  /** What `handle` gets as the event's `payload`. */
  payload: unknown
  /** What its kind of source would have kept. */
  headers?: Readonly<Record<string, string>> | undefined
}

/** A page of an organization's connections. */
export type ConnectionPage<Name extends string = string> = {
  connections: WebhookConnection<Name>[]
  /** Where the next page starts, or null on the last one. */
  cursor: string | null
}

/** A page of what came in from a source or a connection. */
export type ReceivedEventPage<Name extends string = string> = {
  receivedEvents: ReceivedEvent<Name>[]
  /** Where the next page starts, or null on the last one. */
  cursor: string | null
}

/** A page of destinations. */
export type DestinationPage<Metadata = Record<string, unknown> | null, Queue = WebhookQueue> = {
  destinations: WebhookDestinationWithCounts<Metadata, Queue>[]
  /** Where the next page starts, or null on the last one. */
  cursor: string | null
}

/** A page of what was sent, to a destination or about a record. */
export type DeliveryPage = {
  deliveries: WebhookDelivery[]
  /** Where the next page starts, or null on the last one. */
  cursor: string | null
}

/** A page of the attempts of a delivery. */
export type AttemptPage = {
  attempts: WebhookAttempt[]
  /** Where the next page starts, or null on the last one. */
  cursor: string | null
}

type ErasingInput = {
  /**
   * The event that the app makes this call for, such as its own `response.deleted`. Pass its id, so that one stays and
   * the others still hear of it when the app gets it once more.
   */
  exceptEventId?: string | undefined
}

/** The record that the app deleted. */
export type RemoveSubjectInput = SubjectRef & ErasingInput

/** The organization that the app deleted. */
export type RemoveOrganizationInput = { orgId: string } & ErasingInput

/** Whether a removal is done. While it isn't, the app calls again for the next part. */
export type RemovalStep = { done: boolean }

type Call<Input, Output> = { input: Input; output: Output }
type Destination<Schema extends MaybeSchema, Queues extends QueueAdapters> = WebhookDestinationWithCounts<
  MetadataOf<Schema>,
  QueueIn<Queues>
>
type MetadataChange<Schema extends MaybeSchema> =
  MetadataInput<Schema> extends { metadata?: infer Metadata } ? Exclude<Metadata, undefined> : never

/** The names of an app's sources. */
export type SourceNameIn<Sources extends SourceDefinitions> = keyof Sources & string

/** The names of the sources that customers can connect. */
export type ConnectableNameIn<Sources extends SourceDefinitions> = NamesWhere<Sources, true>
/** The names of the services of the app's own. */
export type OwnNameIn<Sources extends SourceDefinitions> = NamesWhere<Sources, false>

// Without knowing the app, any name can be either.
type NamesWhere<Sources extends SourceDefinitions, HasConnections extends boolean> = {
  [Name in keyof Sources & string]: HasConnections extends Sources[Name]["hasConnections"] ? Name : never
}[keyof Sources & string]

/** What each call takes and gives back, for an app with some schema for its metadata, some sources and some queues. */
export type WebhooksCalls<
  Schema extends MaybeSchema = MaybeSchema,
  Sources extends SourceDefinitions = SourceDefinitions,
  Queues extends QueueAdapters = QueueAdapters
> = {
  listEventTypes: Call<Record<never, never> | undefined, { eventTypes: OfferedEventType[] }>
  getEventType: Call<{ type: string }, { eventType: EventTypeExample }>
  listQueueTypes: Call<ListQueueTypesInput | undefined, { queueTypes: QueueTypeIn<Queues>[] }>
  getQueueType: Call<QueueTypeRef<QueueTypeIn<Queues>["type"]>, { queueType: QueueTypeIn<Queues> }>
  list: Call<
    ListDestinationsInput<MetadataFilter<Schema>> | undefined,
    DestinationPage<MetadataOf<Schema>, QueueIn<Queues>>
  >
  create: Call<
    CreateDestinationInput<MetadataInput<Schema>, QueueInputIn<Queues>>,
    {
      destination: Destination<Schema, Queues>
      /** Null for a queue, which isn't sent a signature. */
      secret: NewWebhookSecret | ([QueueIn<Queues>] extends [never] ? never : null)
    }
  >
  get: Call<DestinationRef, { destination: Destination<Schema, Queues> }>
  update: Call<
    UpdateDestinationInput<MetadataChange<Schema>, QueueInputIn<Queues> | QueueIn<Queues>>,
    { destination: Destination<Schema, Queues> }
  >
  remove: Call<DestinationRef, void>
  listSecrets: Call<DestinationRef, { secrets: WebhookSecret[] }>
  rotateSecret: Call<RotateSecretInput, { secret: NewWebhookSecret }>
  getSecret: Call<SecretRef, { secret: WebhookSecret }>
  removeSecret: Call<SecretRef, void>
  listDeliveries: Call<ListDeliveriesInput, DeliveryPage>
  listSubjectDeliveries: Call<ListSubjectDeliveriesInput, DeliveryPage>
  sendTest: Call<SendTestInput, { delivery: WebhookDelivery; attempt: WebhookAttempt }>
  getDelivery: Call<DeliveryRef, { delivery: WebhookDeliveryWithPayload }>
  listAttempts: Call<ListAttemptsInput, AttemptPage>
  resend: Call<DeliveryRef, { delivery: WebhookDelivery; attempt: WebhookAttempt }>
  getAttempt: Call<AttemptRef, { attempt: WebhookAttempt }>
  listSources: Call<
    Record<never, never> | undefined,
    { sources: WebhookSource<OwnNameIn<Sources>, ConnectableNameIn<Sources>>[] }
  >
  getSource: Call<
    SourceRef<SourceNameIn<Sources>>,
    { source: WebhookSource<OwnNameIn<Sources>, ConnectableNameIn<Sources>> }
  >
  listSourceEvents: Call<ListSourceEventsInput<SourceNameIn<Sources>>, ReceivedEventPage<SourceNameIn<Sources>>>
  listConnections: Call<ListConnectionsInput | undefined, ConnectionPage<ConnectableNameIn<Sources>>>
  createConnection: Call<
    CreateConnectionInput<ConnectableNameIn<Sources>>,
    {
      connection: WebhookConnection<ConnectableNameIn<Sources>>
      /** Null while there's none, since the sender still has to show it. */
      secret: NewWebhookConnectionSecret | null
    }
  >
  getConnection: Call<ConnectionRef, { connection: WebhookConnection<ConnectableNameIn<Sources>> }>
  updateConnection: Call<UpdateConnectionInput, { connection: WebhookConnection<ConnectableNameIn<Sources>> }>
  removeConnection: Call<ConnectionRef, void>
  listConnectionSecrets: Call<ConnectionRef, { secrets: WebhookConnectionSecret[] }>
  addConnectionSecret: Call<AddConnectionSecretInput, { secret: NewWebhookConnectionSecret }>
  getConnectionSecret: Call<ConnectionSecretRef, { secret: WebhookConnectionSecret }>
  removeConnectionSecret: Call<ConnectionSecretRef, void>
  listConnectionEvents: Call<ListConnectionEventsInput, ReceivedEventPage<ConnectableNameIn<Sources>>>
  getReceivedEvent: Call<ReceivedEventRef, { receivedEvent: ReceivedEventWithPayload<unknown, SourceNameIn<Sources>> }>
  updateReceivedEvent: Call<UpdateReceivedEventInput, { receivedEvent: ReceivedEvent<SourceNameIn<Sources>> }>
  receive: Call<
    ReceiveInput<OwnNameIn<Sources>>,
    {
      /** How it went, or null for a type that the source doesn't take. */
      receivedEvent: ReceivedEvent<SourceNameIn<Sources>> | null
      /** Whether it had come in before. */
      isRepeat: boolean
    }
  >
  removeSubject: Call<RemoveSubjectInput, RemovalStep>
  removeOrganization: Call<RemoveOrganizationInput, RemovalStep>
  removeUser: Call<{ userId: string }, RemovalStep>
}
