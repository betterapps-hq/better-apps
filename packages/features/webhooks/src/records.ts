// What the calls and webhooks' own events give back.
import type { WebhookEvent } from "./verify.js"

/** Whether a destination gets its events: `paused` keeps them waiting, and `disabled` leaves them out. */
export type DestinationStatus = "enabled" | "paused" | "disabled"

/** Why webhooks turned a destination off: it accepted nothing for days, or it answered `410 Gone`. */
export type StatusReason = "failing" | "gone"

/** How far a delivery is: it waits for a try, it was accepted, or there are no tries left. */
export type DeliveryStatus = "pending" | "delivered" | "failed"

/** Why a receiver didn't answer. */
export type AttemptError = "TIMEOUT" | "UNREACHABLE" | "BLOCKED_ADDRESS"

/** Where events go, and which ones. */
export type WebhookDestination<Metadata = Record<string, unknown> | null> = {
  id: string
  /** The organization whose events it gets, or null outside any and for one that hears from all of them. */
  orgId: string | null
  /** Whether it hears from every organization. Only the app's own server code makes one. */
  allOrgs: boolean
  url: string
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
export type LastAttempt = Pick<WebhookAttempt, "startTime" | "durationMs" | "statusCode" | "error">

/** One event on its way to one destination. */
export type WebhookDelivery = {
  id: string
  destinationId: string
  event: { id: string; type: string; timestamp: Date }
  status: DeliveryStatus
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

/** Something that sends webhooks to the app. */
export type WebhookSource<Name extends string = string> = {
  /** Its name in the app's code, such as `stripe`. */
  name: Name
  /** What kind it is, such as `stripe` or `standardWebhooks`. */
  type: string
  /** What the app takes from it, by the sender's own names, or only `*` for everything. */
  events: string[]
  /** Where it sends to. A page puts the app's own origin in front. */
  path: string
}

/** Something that came in from a source. */
export type ReceivedEvent<Source extends string = string> = {
  /** The same each time the sender repeats it. */
  id: string
  /** The name of its source in the app's code. */
  source: Source
  /** The organization it's about, once the app has said so, or null for one outside any. */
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
