import type { Serialized } from "./client.js"
import type { DatabaseAdapter } from "./database.js"
import type { Actor, Author, Identity } from "./identity.js"
import type { FeatureSchema } from "./schema.js"
import type { Subjects } from "./subjects.js"

/** An event as subscribers receive it. */
export interface BetterAppsEvent<Data = unknown> {
  /** Unique per event, so a subscriber can skip one it has already handled, since delivery is at least once. */
  id: string
  /** The id of the feature that emitted it, or `app` for one of the app's own. */
  feature: string
  type: string
  data: Data
  actor: Actor | null
  author: Author | null
  /** Whether server code marked the change silent, so notifications skip it. */
  silent: boolean
  createdAt: Date
}

/** Declares an event a feature or the app emits. The type parameter types its data in `app.$Infer.Events`. */
export interface EventDefinition<Data = unknown> {
  /** Carries the data type only; it's never set. */
  readonly "~data"?: Data | undefined
}

/** The data an event is declared with, as it's sent. */
export type EventData<Definition> = Definition extends EventDefinition<infer Data> ? Data : unknown

/**
 * What handlers get of each event in a feature's `events`. Events are kept as JSON, so a `Date` arrives as text. A feature
 * exports it for its own events, such as `ReceivedEventData<typeof commentEvents>`, for `EventHandlers`.
 */
export type ReceivedEventData<Events> = {
  [Type in keyof Events]: Serialized<EventData<Events[Type]>>
}

/** Declares an event with the type of its data. */
export function defineEvent<Data = unknown>(): EventDefinition<Data> {
  return {}
}

/** What an event subscriber receives besides the event. */
export interface EventContext {
  /** The app's database. A `batch` also writes the events the subscriber has emitted so far. */
  db: DatabaseAdapter
  identity: Identity
  /** Who can see the app's subjects, such as for checking who an event may reach. */
  subjects: Subjects
  /** Emits one of the subscribing feature's own events, delivered after this one. */
  emit(type: string, data: unknown, options?: EmitOptions): void
}

/** How an emitted event is delivered. */
export interface EmitOptions {
  /**
   * Leaves the event for the next `app.deliverEvents()` instead of delivering it in this run, so a bulk job can do a
   * step per run, such as a few pages at a time, and continue in the next instead of in one long request.
   */
  later?: boolean | undefined
  /**
   * When the event is due, such as tomorrow for a scheduled recheck. It's delivered by the first `app.deliverEvents()`
   * run at or after that time, and implies `later`, so it's never delivered in this run.
   */
  availableAt?: Date | undefined
  /**
   * Who did what the event says, when it isn't the author of the call, such as the guest whose comment was added. Read
   * it from `subjects.getVisitor`, since a call's own `author` is `null` for guests and people a link was made for.
   *
   * `null` names nobody: the event has no author and no actor, such as for a vote whose voters stay private, or a
   * deadline that whoever scheduled it had no part in.
   */
  author?: Author | null | undefined
}

/** Handles another feature's event. Throwing leaves the event in the outbox to be retried. */
export type EventHandler<Data = unknown> = {
  // A method, so a subscriber may type the event's data more narrowly than `unknown`.
  handle(event: BetterAppsEvent<Data>, context: EventContext): void | Promise<void>
}["handle"]

/**
 * Handlers for some of one feature's events, each with its event's data typed. It takes the type that the feature
 * exports for its events' data, such as `{ … } satisfies EventHandlers<DomainsEventData>`.
 */
export type EventHandlers<EventData> = {
  readonly [Type in keyof EventData]?: EventHandler<EventData[Type]> | undefined
}

/** The model of the core's outbox table, which holds events until every subscriber has handled them. */
export const eventModel = "betterAppsEvent"

/** The outbox table. It's generated with the features' tables. */
export const eventTables: FeatureSchema = {
  [eventModel]: {
    fields: {
      feature: { type: "string", required: true },
      type: { type: "string", required: true },
      data: { type: "json", required: false },
      actor: { type: "json", required: false },
      author: { type: "json", required: false },
      silent: { type: "boolean", required: true, defaultValue: false },
      createdAt: { type: "date", required: true },
      /** When the event can next be delivered: when it's written, then after each attempt's lease or backoff. */
      availableAt: { type: "date", required: true },
      attempts: { type: "number", required: true, defaultValue: 0 },
      lastError: { type: "string", required: false }
    },
    indexes: [{ fields: ["availableAt"] }]
  }
}
