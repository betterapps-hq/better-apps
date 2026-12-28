import { defineEvent, type EventDefinition, type ReceivedEventData } from "better-apps"
import type { MaybeSchema, MetadataOf } from "./data.js"
import type { WebhookDelivery, WebhookDestination } from "./records.js"

type AboutDestination<Schema extends MaybeSchema> = { destination: WebhookDestination<MetadataOf<Schema>> }

/** What each of webhooks' own events carries. None has a secret. */
export type WebhooksEvents<Schema extends MaybeSchema = MaybeSchema> = {
  /** Someone added a destination. */
  "destination.created": EventDefinition<AboutDestination<Schema>>
  /** Someone changed it. `changed` has the names of the fields. */
  "destination.updated": EventDefinition<AboutDestination<Schema> & { changed: string[] }>
  /** Someone removed it. It's as it was before that. */
  "destination.removed": EventDefinition<AboutDestination<Schema>>
  /** It has accepted nothing for an hour. Sent once, until it accepts something. */
  "destination.failing": EventDefinition<AboutDestination<Schema>>
  /** Webhooks paused it, since it accepted nothing for days. */
  "destination.paused": EventDefinition<AboutDestination<Schema>>
  /** Webhooks disabled it, since it answered `410 Gone`. */
  "destination.disabled": EventDefinition<AboutDestination<Schema>>
  /** Someone made a new secret for it, which `secretId` names. */
  "secret.rotated": EventDefinition<AboutDestination<Schema> & { secretId: string }>
  /** Someone removed one of its earlier secrets before its time. */
  "secret.removed": EventDefinition<AboutDestination<Schema> & { secretId: string }>
  /** One event ran out of tries. */
  "delivery.failed": EventDefinition<AboutDestination<Schema> & { delivery: WebhookDelivery }>
}

/**
 * Webhooks' own events. They don't say which organization they're about, so no destination can choose them. Otherwise a
 * `delivery.failed` that's sent to a destination that fails would make the next one.
 */
export const webhooksEvents = <Schema extends MaybeSchema = MaybeSchema>(): WebhooksEvents<Schema> => ({
  "destination.created": defineEvent(),
  "destination.updated": defineEvent(),
  "destination.removed": defineEvent(),
  "destination.failing": defineEvent(),
  "destination.paused": defineEvent(),
  "destination.disabled": defineEvent(),
  "secret.rotated": defineEvent(),
  "secret.removed": defineEvent(),
  "delivery.failed": defineEvent()
})

/** What handlers in `on` get of webhooks' events, for `EventHandlers`. Dates are text in it. */
export type WebhooksEventData<Schema extends MaybeSchema = MaybeSchema> = ReceivedEventData<WebhooksEvents<Schema>>
