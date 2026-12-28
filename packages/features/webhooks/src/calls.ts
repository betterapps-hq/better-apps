// What each call takes and answers, typed by the app's own schema.
import type { MaybeSchema, MetadataFilter, MetadataInput, MetadataOf } from "./data.js"
import type { SourceDefinitions } from "./defineSource.js"
import type {
  DeliveryStatus,
  DestinationStatus,
  EventTypeExample,
  NewWebhookSecret,
  OfferedEventType,
  ReceivedEvent,
  ReceivedEventStatus,
  ReceivedEventWithPayload,
  WebhookAttempt,
  WebhookDelivery,
  WebhookDeliveryWithPayload,
  WebhookDestination,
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

/** A destination to add. */
export type CreateDestinationInput<Metadata = { metadata?: Record<string, unknown> | undefined }> = WhoseInput & {
  /** Where events go: an address that starts with `https://` and that anyone on the internet can reach. */
  url: string
  /** The events to send, by their names from `listEventTypes`, or `["*"]` for all of them. */
  events: readonly string[]
  description?: string | undefined
} & Metadata

/** The destination a call is about. */
export type DestinationRef = { destinationId: string }

/** What to change about a destination. What's left out stays as it is. */
export type UpdateDestinationInput<Metadata = Record<string, unknown>> = DestinationRef & {
  /** A new address. What waits goes there, with all its tries ahead of it. */
  url?: string | undefined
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

/** Which of a destination's deliveries to list. The newest come first unless `direction` says otherwise. */
export type ListDeliveriesInput = DestinationRef &
  PageInput & {
    /** Only those with one of these statuses. */
    status?: readonly DeliveryStatus[] | undefined
    /** Only those from this moment on. */
    from?: Date | string | undefined
    /** Only those before this moment. */
    to?: Date | string | undefined
  }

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

/** One of the app's sources, by its name in the code. */
export type SourceRef<Name extends string = string> = { source: Name }

/** Which of the things that came in from a source to list. The newest come first unless `direction` says otherwise. */
export type ListSourceEventsInput<Name extends string = string> = SourceRef<Name> &
  PageInput & {
    /** Only those with one of these statuses. */
    status?: readonly ReceivedEventStatus[] | undefined
    /** Only those from this moment on. */
    from?: Date | string | undefined
    /** Only those before this moment. */
    to?: Date | string | undefined
  }

/** The received event a call is about. */
export type ReceivedEventRef = { receivedEventId: string }

/** Something that came in, to handle again. */
export type UpdateReceivedEventInput = ReceivedEventRef & {
  /** It's handled right away, with all its tries ahead of it. */
  status: "pending"
}

/** Something that a source would have sent. */
export type ReceiveInput<Name extends string = string> = SourceRef<Name> & {
  /** The sender's own id for it, so it isn't handled twice when the sender does send it. */
  id: string
  /** The sender's own name for what happened. */
  type: string
  /** What `handle` gets as the event's `payload`. */
  payload: unknown
  /** What its kind of source would have kept. */
  headers?: Readonly<Record<string, string>> | undefined
}

/** A page of what came in from a source. */
export type ReceivedEventPage<Name extends string = string> = {
  receivedEvents: ReceivedEvent<Name>[]
  /** Where the next page starts, or null on the last one. */
  cursor: string | null
}

/** A page of destinations. */
export type DestinationPage<Metadata = Record<string, unknown> | null> = {
  destinations: WebhookDestination<Metadata>[]
  /** Where the next page starts, or null on the last one. */
  cursor: string | null
}

/** A page of a destination's log. */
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

/** Whether a removal is done. While it isn't, the app calls again for the next part. */
export type RemovalStep = { done: boolean }

type Call<Input, Output> = { input: Input; output: Output }
type Destination<Schema extends MaybeSchema> = WebhookDestination<MetadataOf<Schema>>
type MetadataChange<Schema extends MaybeSchema> =
  MetadataInput<Schema> extends { metadata?: infer Metadata } ? Exclude<Metadata, undefined> : never

/** The names of an app's sources. */
export type SourceNameIn<Sources extends SourceDefinitions> = keyof Sources & string

/** What each call takes and gives back, for an app whose metadata has some schema and that has some sources. */
export type WebhooksCalls<
  Schema extends MaybeSchema = MaybeSchema,
  Sources extends SourceDefinitions = SourceDefinitions
> = {
  listEventTypes: Call<Record<never, never> | undefined, { eventTypes: OfferedEventType[] }>
  getEventType: Call<{ type: string }, { eventType: EventTypeExample }>
  list: Call<ListDestinationsInput<MetadataFilter<Schema>> | undefined, DestinationPage<MetadataOf<Schema>>>
  create: Call<
    CreateDestinationInput<MetadataInput<Schema>>,
    { destination: Destination<Schema>; secret: NewWebhookSecret }
  >
  get: Call<DestinationRef, { destination: Destination<Schema> }>
  update: Call<UpdateDestinationInput<MetadataChange<Schema>>, { destination: Destination<Schema> }>
  remove: Call<DestinationRef, void>
  listSecrets: Call<DestinationRef, { secrets: WebhookSecret[] }>
  rotateSecret: Call<RotateSecretInput, { secret: NewWebhookSecret }>
  getSecret: Call<SecretRef, { secret: WebhookSecret }>
  removeSecret: Call<SecretRef, void>
  listDeliveries: Call<ListDeliveriesInput, DeliveryPage>
  sendTest: Call<SendTestInput, { delivery: WebhookDelivery; attempt: WebhookAttempt }>
  getDelivery: Call<DeliveryRef, { delivery: WebhookDeliveryWithPayload }>
  listAttempts: Call<ListAttemptsInput, AttemptPage>
  resend: Call<DeliveryRef, { delivery: WebhookDelivery; attempt: WebhookAttempt }>
  getAttempt: Call<AttemptRef, { attempt: WebhookAttempt }>
  listSources: Call<Record<never, never> | undefined, { sources: WebhookSource<SourceNameIn<Sources>>[] }>
  getSource: Call<SourceRef<SourceNameIn<Sources>>, { source: WebhookSource<SourceNameIn<Sources>> }>
  listSourceEvents: Call<ListSourceEventsInput<SourceNameIn<Sources>>, ReceivedEventPage<SourceNameIn<Sources>>>
  getReceivedEvent: Call<ReceivedEventRef, { receivedEvent: ReceivedEventWithPayload<unknown, SourceNameIn<Sources>> }>
  updateReceivedEvent: Call<UpdateReceivedEventInput, { receivedEvent: ReceivedEvent<SourceNameIn<Sources>> }>
  receive: Call<
    ReceiveInput<SourceNameIn<Sources>>,
    {
      /** How it went, or null for a type that the source doesn't take. */
      receivedEvent: ReceivedEvent<SourceNameIn<Sources>> | null
      /** Whether it had come in before. */
      isRepeat: boolean
    }
  >
  removeOrganization: Call<{ orgId: string }, RemovalStep>
  removeUser: Call<{ userId: string }, RemovalStep>
}
