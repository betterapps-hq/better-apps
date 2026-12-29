import type { Author, FeatureSchema } from "better-apps"
import type { Refusal } from "./errors.js"
import type { WebhookQueue } from "./queueAdapter.js"
import type {
  AttemptError,
  DeliveryStatus,
  DestinationStatus,
  ReceivedEventWithPayload,
  StatusReason
} from "./records.js"

export const destinationModel = "webhookDestination"
export const subscriptionModel = "webhookSubscription"
export const secretModel = "webhookSecret"
export const eventModel = "webhookEvent"
export const eventSubjectModel = "webhookEventSubject"
export const deliveryModel = "webhookDelivery"
export const attemptModel = "webhookAttempt"
export const connectionModel = "webhookConnection"
export const receivedEventModel = "webhookReceivedEvent"

/** Where a destination's events go, as the table holds it. */
export type PlaceRow =
  | { url: string; queue: null; encryptedCredentials: null }
  | {
      url: null
      /** What was filled in, without the token. */
      queue: WebhookQueue
      /** The token, or `null` for a kind of queue that has none. */
      encryptedCredentials: string | null
    }

/** A destination as the table holds it. What it chose is in subscriptions. */
export type DestinationRow = PlaceRow & {
  id: string
  orgId: string | null
  allOrgs: boolean
  description: string | null
  metadata: Record<string, unknown> | null
  status: DestinationStatus
  statusReason: StatusReason | null
  failingSince: Date | null
  /** When the app was told that it's failing. */
  warnedAt: Date | null
  /** When a run should look at it again, or `null` while nothing waits. */
  nextSendTime: Date | null
  createdBy: string | null
  createdAt: Date
  updatedAt: Date
  /** When it was removed. It's hidden from then on, and the row goes once its log is deleted. */
  removedAt: Date | null
}

export type SubscriptionRow = { id: string; destinationId: string; eventType: string }

/** What a destination's requests are signed with, or what a connection's are checked with. One of the two ids is set. */
export type SecretRow = {
  id: string
  destinationId: string | null
  connectionId: string | null
  encryptedSecret: string
  createdAt: Date
  /** `null` for the newest. */
  expiresAt: Date | null
}

export type EventRow = {
  /** The event's own id, so the same one is never saved twice. */
  id: string
  /** Empty once the event is erased. Then only its id and times are left. */
  type: string
  orgId: string | null
  author: Author | null
  data: unknown
  /** Whether somebody tried a destination out with it, so its data is made up. */
  isTest: boolean
  /** When it happened. */
  timestamp: Date
  /** When it was saved here, or when core last handed it over again. */
  createdAt: Date
}

/** A record that an event is about. The ids of an event's rows keep the order that it named them in. */
export type EventSubjectRow = {
  id: string
  eventId: string
  subjectType: string
  subjectId: string
  /** The same as its deliveries', so the newest about a record are found without looking at those. */
  createdAt: Date
}

export type DeliveryRow = {
  id: string
  eventId: string
  destinationId: string
  status: DeliveryStatus
  /** Tries that were started, so a server that stops halfway doesn't try forever. */
  attemptCount: number
  /** When it's due, or until when somebody is trying it. `null` once it's over. */
  nextAttemptTime: Date | null
  createdAt: Date
}

export type AttemptRow = {
  id: string
  deliveryId: string
  /** Whether somebody asked for it, so it says nothing about the tries that webhooks makes. */
  isManual: boolean
  startTime: Date
  durationMs: number
  statusCode: number | null
  error: AttemptError | null
  responseBody: string | null
}

/** A customer's own system that sends to the app. */
export type ConnectionRow = {
  /** A part of its address. */
  id: string
  /** The name of its source in the app's code. */
  source: string
  orgId: string | null
  description: string | null
  lastReceivedAt: Date | null
  lastRefusedAt: Date | null
  lastRefusal: Refusal | null
  /** Until when it's refused, since it sent more in an hour than it may. */
  limitedUntil: Date | null
  createdBy: string | null
  createdAt: Date
  updatedAt: Date
  /** When it was removed. It's hidden from then on, and the row goes once its log is deleted. */
  removedAt: Date | null
}

/**
 * Something that came in. Its `id` is made from the sender's own id and its connection, or its source for one of the
 * app's own. So the same one is never saved twice.
 *
 * While it's `pending`, `nextAttemptTime` is when it's due, or until when somebody is handling it. `error` is empty while
 * somebody is. So one that's due without an error, after a try, is from a server that stopped halfway.
 */
export type ReceivedRow = ReceivedEventWithPayload

const destination = { model: destinationModel, field: "id", onDelete: "cascade" } as const
const event = { model: eventModel, field: "id", onDelete: "cascade" } as const
const connection = { model: connectionModel, field: "id", onDelete: "cascade" } as const

/** What webhooks keeps. `docs/tables.md` says what each index is for. */
export const webhooksSchema: FeatureSchema = {
  [destinationModel]: {
    fields: {
      orgId: { type: "string", required: false, sortable: true },
      allOrgs: { type: "boolean", defaultValue: false },
      url: { type: "string", required: false },
      queue: { type: "json", required: false },
      encryptedCredentials: { type: "string", required: false },
      description: { type: "string", required: false },
      metadata: { type: "json", required: false },
      status: { type: "string" },
      statusReason: { type: "string", required: false },
      failingSince: { type: "date", required: false },
      warnedAt: { type: "date", required: false },
      nextSendTime: { type: "date", required: false },
      createdBy: { type: "string", required: false },
      createdAt: { type: "date" },
      updatedAt: { type: "date" },
      removedAt: { type: "date", required: false }
    },
    indexes: [{ fields: ["orgId", "createdAt"] }, { fields: ["nextSendTime"] }]
  },
  [subscriptionModel]: {
    fields: {
      destinationId: { type: "string", references: destination },
      eventType: { type: "string", sortable: true }
    },
    indexes: [{ fields: ["destinationId", "eventType"], unique: true }]
  },
  [secretModel]: {
    fields: {
      destinationId: { type: "string", required: false, references: destination },
      connectionId: { type: "string", required: false, references: connection },
      encryptedSecret: { type: "string" },
      createdAt: { type: "date" },
      expiresAt: { type: "date", required: false }
    },
    indexes: [{ fields: ["destinationId"] }, { fields: ["connectionId"] }]
  },
  [eventModel]: {
    fields: {
      type: { type: "string" },
      orgId: { type: "string", required: false, sortable: true },
      author: { type: "json", required: false },
      data: { type: "json", required: false },
      isTest: { type: "boolean", defaultValue: false },
      timestamp: { type: "date" },
      createdAt: { type: "date" }
    },
    indexes: [{ fields: ["createdAt"] }, { fields: ["orgId"] }]
  },
  [eventSubjectModel]: {
    fields: {
      eventId: { type: "string", references: event },
      subjectType: { type: "string" },
      subjectId: { type: "string" },
      createdAt: { type: "date" }
    },
    indexes: [{ fields: ["subjectId", "subjectType", "createdAt"] }, { fields: ["eventId"] }]
  },
  [deliveryModel]: {
    fields: {
      eventId: { type: "string", references: event },
      destinationId: { type: "string", references: destination },
      status: { type: "string", sortable: true },
      attemptCount: { type: "number", defaultValue: 0 },
      nextAttemptTime: { type: "date", required: false },
      createdAt: { type: "date" }
    },
    indexes: [
      { fields: ["eventId", "destinationId"], unique: true },
      { fields: ["destinationId", "nextAttemptTime"] },
      { fields: ["destinationId", "createdAt"] },
      { fields: ["destinationId", "status", "createdAt"] }
    ]
  },
  [attemptModel]: {
    fields: {
      deliveryId: { type: "string", references: { model: deliveryModel, field: "id", onDelete: "cascade" } },
      isManual: { type: "boolean", defaultValue: false },
      startTime: { type: "date" },
      durationMs: { type: "number" },
      statusCode: { type: "number", required: false },
      error: { type: "string", required: false },
      responseBody: { type: "string", required: false }
    },
    indexes: [{ fields: ["deliveryId", "startTime"] }]
  },
  [connectionModel]: {
    fields: {
      source: { type: "string" },
      orgId: { type: "string", required: false, sortable: true },
      description: { type: "string", required: false },
      lastReceivedAt: { type: "date", required: false },
      lastRefusedAt: { type: "date", required: false },
      lastRefusal: { type: "string", required: false },
      limitedUntil: { type: "date", required: false },
      createdBy: { type: "string", required: false },
      createdAt: { type: "date" },
      updatedAt: { type: "date" },
      removedAt: { type: "date", required: false }
    },
    indexes: [{ fields: ["orgId", "createdAt"] }, { fields: ["removedAt"] }]
  },
  [receivedEventModel]: {
    fields: {
      source: { type: "string", sortable: true },
      connectionId: { type: "string", required: false, references: connection },
      externalId: { type: "string" },
      type: { type: "string" },
      orgId: { type: "string", required: false, sortable: true },
      payload: { type: "json", required: false },
      headers: { type: "json" },
      status: { type: "string", sortable: true },
      attemptCount: { type: "number", defaultValue: 0 },
      nextAttemptTime: { type: "date", required: false },
      error: { type: "string", required: false },
      createdAt: { type: "date" },
      handledAt: { type: "date", required: false }
    },
    indexes: [
      { fields: ["source", "nextAttemptTime", "orgId"] },
      { fields: ["source", "createdAt"] },
      { fields: ["source", "status", "createdAt"] },
      { fields: ["connectionId", "createdAt"] },
      { fields: ["connectionId", "status", "createdAt"] },
      { fields: ["createdAt"] },
      { fields: ["orgId"] }
    ]
  }
}
