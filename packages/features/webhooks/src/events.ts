import { defineEvent, type EventDefinition, type OrgEventDefinition, type ReceivedEventData } from "better-apps"
import type { MaybeSchema, MetadataOf } from "./data.js"
import type { QueueAdapters, QueueIn } from "./queueAdapter.js"
import type { ReceivedEvent, WebhookConnection, WebhookDelivery, WebhookDestination } from "./records.js"

type AboutDestination<Schema extends MaybeSchema, Queues extends QueueAdapters> = {
  destination: WebhookDestination<MetadataOf<Schema>, QueueIn<Queues>>
}

/** What each of webhooks' own events carries. None has a secret. */
export type WebhooksEvents<Schema extends MaybeSchema = MaybeSchema, Queues extends QueueAdapters = QueueAdapters> = {
  /** Someone added a destination. */
  "destination.created": EventDefinition<AboutDestination<Schema, Queues>>
  /** Someone changed it. `changed` has the names of the fields. */
  "destination.updated": EventDefinition<AboutDestination<Schema, Queues> & { changed: string[] }>
  /** Someone removed it. It's as it was before that. */
  "destination.removed": EventDefinition<AboutDestination<Schema, Queues>>
  /** It has accepted nothing for an hour. Sent once, until it accepts something. */
  "destination.failing": EventDefinition<AboutDestination<Schema, Queues>>
  /** Webhooks paused it, since it accepted nothing for days. */
  "destination.paused": EventDefinition<AboutDestination<Schema, Queues>>
  /** Webhooks disabled it, since it answered `410 Gone`. */
  "destination.disabled": EventDefinition<AboutDestination<Schema, Queues>>
  /** Someone made a new secret for it, which `secretId` names. */
  "secret.rotated": EventDefinition<AboutDestination<Schema, Queues> & { secretId: string }>
  /** Someone removed one of its earlier secrets before its time. */
  "secret.removed": EventDefinition<AboutDestination<Schema, Queues> & { secretId: string }>
  /** One event ran out of tries. */
  "delivery.failed": EventDefinition<AboutDestination<Schema, Queues> & { delivery: WebhookDelivery }>
  /** Someone connected a system of their own. */
  "connection.created": EventDefinition<{ connection: WebhookConnection }>
  /** Someone changed its description, or added or removed a secret. `changed` has `description` or `secret`. */
  "connection.updated": EventDefinition<{ connection: WebhookConnection; changed: string[] }>
  /** Someone removed it. It's as it was before that. */
  "connection.removed": EventDefinition<{ connection: WebhookConnection }>
  /** It sent more in an hour than it may, so it's refused for a while. Sent once, until it stops doing so. */
  "connection.limited": EventDefinition<{ connection: WebhookConnection }>
  /** The app's code didn't work for 3 days for something that came in, or refused it. It doesn't have the payload. */
  "receivedEvent.failed": EventDefinition<{ receivedEvent: ReceivedEvent }>
}

/**
 * Webhooks' own events. They don't say which organization they're about, so no destination can choose them. Otherwise a
 * `delivery.failed` that's sent to a destination that fails would make the next one.
 */
export const webhooksEvents = <
  Schema extends MaybeSchema = MaybeSchema,
  Queues extends QueueAdapters = QueueAdapters
>(): WebhooksEvents<Schema, Queues> => ({
  "destination.created": defineEvent(),
  "destination.updated": defineEvent(),
  "destination.removed": defineEvent(),
  "destination.failing": defineEvent(),
  "destination.paused": defineEvent(),
  "destination.disabled": defineEvent(),
  "secret.rotated": defineEvent(),
  "secret.removed": defineEvent(),
  "delivery.failed": defineEvent(),
  "connection.created": defineEvent(),
  "connection.updated": defineEvent(),
  "connection.removed": defineEvent(),
  "connection.limited": defineEvent(),
  "receivedEvent.failed": defineEvent()
})

/**
 * The events that sources hand on, so a destination can choose them and no other feature can have one with the same
 * name. Webhooks sends these itself and never emits them, so whose one is comes with it and not from here.
 */
export const forwardedEvents = (types: readonly string[]): Record<string, OrgEventDefinition> =>
  Object.fromEntries(types.map((type) => [type, defineEvent({ getOrgId: () => null })]))

/** What handlers in `on` get of webhooks' events, for `EventHandlers`. Dates are text in it. */
export type WebhooksEventData<
  Schema extends MaybeSchema = MaybeSchema,
  Queues extends QueueAdapters = QueueAdapters
> = ReceivedEventData<WebhooksEvents<Schema, Queues>>
