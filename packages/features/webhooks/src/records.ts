// What the calls and webhooks' own events give back.
import type { SubjectRef } from "better-apps"
import type { Refusal } from "./errors.js"
import type { WebhookQueue } from "./queueAdapter.js"
import type { WebhookEvent } from "./verify.js"

/** Whether a destination gets its events: `paused` keeps them waiting, and `disabled` leaves them out. */
export type DestinationStatus = "enabled" | "paused" | "disabled"

/** Why webhooks turned a destination off: it accepted nothing for days, or it answered `410 Gone`. */
export type StatusReason = "failing" | "gone"

/** How far a delivery is: it waits for a try, it was accepted, or there are no tries left. */
export type DeliveryStatus = "pending" | "delivered" | "failed"

/** Why a receiver didn't answer. `TOO_LARGE` says that the event doesn't fit in its queue, so it was never sent. */
export type AttemptError = "TIMEOUT" | "UNREACHABLE" | "BLOCKED_ADDRESS" | "TOO_LARGE"

/** Where events go: to an address, or to a queue in an app that offers some. */
export type WebhookTarget<Queue> =
  | {
      /** Null for a queue. */
      url: string
      /** Null for an address. */
      queue: null
    }
  | ([Queue] extends [never]
      ? never
      : {
          url: null
          /** What was filled in, without the token. */
          queue: Queue
        })

/** Where events go, and which ones. In an app without `queues`, that's always an address. */
export type WebhookDestination<
  Metadata = Record<string, unknown> | null,
  Queue = WebhookQueue
> = WebhookTarget<Queue> & {
  id: string
  /** The organization whose events it gets, or null outside any and for one that hears from all of them. */
  orgId: string | null
  /** Whether it hears from every organization. Only the app's own server code makes one. */
  allOrgs: boolean
  description: string | null
  /** The app's own data, with the type of its schema. Null without one. */
  metadata: Metadata
  /** The events it chose, by name, or only `*` for all of them. */
  events: string[]
  status: DestinationStatus
  /** Why webhooks paused or disabled it, or null when a person did. */
  statusReason: StatusReason | null
  /** Since when it has accepted nothing, or null while it does. */
  failingSince: Date | null
  /** Who added it, or null when nobody in particular did. */
  createdBy: string | null
  createdAt: Date
  updatedAt: Date
}

/** A destination with what waits and what failed, as calls answer it. Tests don't count. */
export type WebhookDestinationWithCounts<
  Metadata = Record<string, unknown> | null,
  Queue = WebhookQueue
> = WebhookDestination<Metadata, Queue> & {
  /** How many deliveries still wait for a try. */
  pendingCount: number
  /** How many in the log have no tries left. One that arrives when it's sent again no longer counts. */
  failedCount: number
  /** When it's sent something again, or null when nothing waits or it isn't enabled. */
  nextAttemptTime: Date | null
}

/** What a destination's requests are signed with, without the secret itself. */
export type WebhookSecret = {
  id: string
  destinationId: string
  createdAt: Date
  /** Null for the newest, which doesn't run out. */
  expiresAt: Date | null
}

/** A secret that was just made. */
export type NewWebhookSecret = WebhookSecret & {
  /** The secret itself, which starts with `whsec_`. It's shown once, and nobody can read it again. */
  value: string
}

/** An event that a destination can choose. */
export type OfferedEventType = {
  /** The id of the feature it's from, or `app` for one of the app's own. */
  feature: string
  type: string
  /** Whether `getEventType` has an example of it. */
  hasExample: boolean
}

/** An event that a destination can choose, with what it looks like. */
export type EventTypeExample = {
  /** The id of the feature it's from, or `app` for one of the app's own. */
  feature: string
  type: string
  /** What its `data` looks like when it's sent, or null when the app gave no example. */
  example: unknown
}

/** One try of a delivery. */
export type WebhookAttempt = {
  id: string
  deliveryId: string
  /** Whether the receiver accepted it. */
  status: "delivered" | "failed"
  /** Whether somebody asked for it, with a test or by sending it again. */
  isManual: boolean
  startTime: Date
  durationMs: number
  /** What the receiver answered, or null when it didn't. */
  statusCode: number | null
  /** Why there was no answer, or null when there was. */
  error: AttemptError | null
  /** The first 1 KB of what came back, or null when that was nothing. */
  responseBody: string | null
}

/** How the last try of a delivery went. */
export type LastAttempt = Pick<WebhookAttempt, "status" | "startTime" | "durationMs" | "statusCode" | "error">

/** One event on its way to one destination. */
export type WebhookDelivery = {
  id: string
  destinationId: string
  event: {
    id: string
    type: string
    timestamp: Date
    /** Whether it was made up, to try the destination out. */
    isTest: boolean
    /** The records it's about, the most specific first. Empty for a test, and when the event names none. */
    subjects: SubjectRef[]
  }
  status: DeliveryStatus
  /** How many times it was tried, also when somebody asked for it. */
  attemptCount: number
  /** Null when nothing is planned: it's over, the destination is off, or it waits for the destination to answer. */
  nextAttemptTime: Date | null
  /** How the last try went, or null before the first. */
  lastAttempt: LastAttempt | null
  createdAt: Date
}

/** A delivery with what's sent. */
export type WebhookDeliveryWithPayload = WebhookDelivery & {
  /** The body of its requests. */
  payload: WebhookEvent
}

/** How far something that came in is: it waits for the app's code, that worked, or it's given up on. */
export type ReceivedEventStatus = "pending" | "handled" | "failed"

/** Who makes the secret of a connection: its sender shows one, or asks for one that the app makes. */
export type SecretFrom = "sender" | "app"

type AboutSource = {
  /** What kind it is, such as `stripe` or `standardWebhooks`. */
  type: string
  /** What the app takes from it, by the sender's own names, or only `*` for everything. */
  events: string[]
  /** Who makes a connection's secret: the sender shows one, or it asks for one that the app makes. */
  secretFrom: SecretFrom
}

/** Something that sends webhooks to the app: a service of the app's own, or a kind of system that customers connect. */
export type WebhookSource<Own extends string = string, Connectable extends string = string> =
  | (AboutSource & {
      /** Its name in the app's code, such as `stripe`. */
      name: Own
      hasConnections: false
      /** Where it sends to. A page puts the app's own origin in front. */
      path: string
    })
  | (AboutSource & {
      /** Its name in the app's code, such as `shops`. */
      name: Connectable
      /** Customers connect one of their own, and each connection has a path. */
      hasConnections: true
      path: null
    })

/** A customer's own system that sends to the app. */
export type WebhookConnection<Source extends string = string> = {
  id: string
  /** The organization it belongs to, which what comes in is about. */
  orgId: string | null
  /** The name of its source in the app's code. */
  source: Source
  /** Where it sends to. A page puts the app's own origin in front. */
  path: string
  description: string | null
  /** Whether it has a secret. It refuses everything until then. */
  hasSecret: boolean
  /** When something last came in, or null. It's up to a minute behind. */
  lastReceivedAt: Date | null
  /** When something was last refused, or null. It's up to a minute behind, and a new secret empties it. */
  lastRefusedAt: Date | null
  /** Why that was refused, or null. */
  lastRefusal: Refusal | null
  /** Who added it, or null when nobody in particular did. */
  createdBy: string | null
  createdAt: Date
  updatedAt: Date
}

/** What a connection's requests are checked with, without the secret itself. */
export type WebhookConnectionSecret = {
  id: string
  connectionId: string
  createdAt: Date
  /** Null for the newest, which doesn't run out. */
  expiresAt: Date | null
}

/** A secret of a connection that was just added. */
export type NewWebhookConnectionSecret = WebhookConnectionSecret & {
  /** The secret itself. It's shown once, and nobody can read it again. */
  value: string
}

/** Something that came in from a source. */
export type ReceivedEvent<Source extends string = string> = {
  /** The same each time the sender repeats it. */
  id: string
  /** The name of its source in the app's code. */
  source: Source
  /** The connection it came in from, or null for one of the app's own services. */
  connectionId: string | null
  /** The organization it's about: its connection's, or what `getOrgId` said. Null for one outside any. */
  orgId: string | null
  /** The sender's own id for it. */
  externalId: string
  /** The sender's own name for what happened. */
  type: string
  /** The few headers that its kind of source keeps. */
  headers: Record<string, string>
  status: ReceivedEventStatus
  /** How many times the app's code was started for it, since it came in or since somebody had it handled again. */
  attemptCount: number
  /** When it's handled again, or null once it's over. */
  nextAttemptTime: Date | null
  /** What went wrong the last time, or null. */
  error: string | null
  createdAt: Date
  handledAt: Date | null
}

/** Something that came in, with what was sent. */
export type ReceivedEventWithPayload<Payload = unknown, Source extends string = string> = ReceivedEvent<Source> & {
  payload: Payload
}
