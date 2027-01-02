import type { DatabaseAdapter } from "@better-apps/core"
import type { FeatureSchema } from "@better-apps/core"
import type { Serialized } from "./client"
import type { Actor, Author, Identity } from "./identity"
import type { SubjectRef, Subjects } from "./subjects"
import type { Measure } from "./telemetry"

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
  // The options of `defineEvent`, which types them by the event's data. Here they take `never`, so events with any data
  // fit in one list, and `EventData` reads the type from `~data` alone.
  readonly getOrgId?: ((data: never) => string | null) | undefined
  readonly getSubjects?: ((data: never) => readonly SubjectRef[]) | undefined
  readonly isRestricted?: ((data: never, context: { subjects: Subjects }) => boolean | Promise<boolean>) | undefined
  readonly omit?: readonly string[] | undefined
  readonly example?: unknown
}

/** An event that says which organization it's about, so a feature with `onAny` hears it. */
export interface OrgEventDefinition<Data = unknown> extends EventDefinition<Data> {
  readonly getOrgId: (data: never) => string | null
}

/** Whose an event is, and what of it the features that hear every event get. */
export interface OrgEventOptions<Data> {
  /**
   * The organization the event is about, or `null` for one outside any, which empty text counts as too. It's asked about
   * the data as it's sent, and again as it was kept, when dates are text.
   */
  getOrgId: (data: Data | Serialized<Data>) => string | null
  /**
   * The records the event is about, the most specific first, such as an answer and then its form. Webhooks finds what it
   * sent by them. It's asked about the same data as `getOrgId`. Without it, the event names none.
   */
  getSubjects?: ((data: Data | Serialized<Data>) => readonly SubjectRef[]) | undefined
  /**
   * Whether only some people in the organization may see what it's about. It's asked when the event is delivered, and one
   * that throws is asked again later. The default is that everyone may.
   */
  isRestricted?: ((data: Serialized<Data>, context: { subjects: Subjects }) => boolean | Promise<boolean>) | undefined
  /** Fields of the data that `onAny` never gets, such as the old text of a deleted comment. Handlers in `on` do. */
  omit?: readonly (keyof Data & string)[] | undefined
  /** Data the event could have, made up, such as for trying out what receives it. */
  example?: Data | undefined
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

/** Declares an event with the type of its data, and that it says which organization it's about. */
export function defineEvent<Data = unknown>(options: OrgEventOptions<Data>): OrgEventDefinition<Data>
/** Declares an event with the type of its data. Without options, only handlers in `on` hear it. */
export function defineEvent<Data = unknown>(): EventDefinition<Data>
export function defineEvent(options: EventDefinition = {}): EventDefinition {
  return options
}

/** An event that says which organization it's about, without the fields its declaration leaves out with `omit`. */
export interface OrgEvent<Data = unknown> extends BetterAppsEvent<Data> {
  /** The organization it's about, or `null` for one outside any. */
  orgId: string | null
  /** The records it's about, the most specific first. Empty when its declaration names none. */
  subjects: readonly SubjectRef[]
}

/** A type of event that says which organization it's about, as `context.eventTypes` lists them. */
export interface OrgEventType {
  /** The id of the feature that declares it, or `app` for one of the app's own. */
  feature: string
  type: string
  /** Its example, without the fields its declaration leaves out with `omit`. Missing when it has none. */
  example?: unknown
}

/** How a feature hears every event that says which organization it's about: each feature's, and the app's own. */
export interface OnAny<Events = NoEvents> {
  /**
   * Which of the events to save, in the same order. It's asked once for each write, before it, and only about events that
   * no handler in `on` hears, since those are saved anyway. An event that no feature wants isn't saved. Dates in `data`
   * aren't text yet. When it throws, the events are saved. `db` reads inside the app's own transaction when the event is
   * sent in one, so don't use another. A query that fails there undoes the transaction on PostgreSQL.
   */
  wants(events: readonly OrgEvent[], context: { db: DatabaseAdapter }): Promise<readonly boolean[]>
  /**
   * Handles one event. It also gets events this feature didn't want, when a handler in `on` or another feature did.
   * Throwing leaves the event in the outbox to be retried.
   */
  handle(event: OrgEvent & { isRestricted: boolean }, context: EventContext<Events>): void | Promise<void>
}

/** The events of a feature that isn't declared with `setupFeature`: none, so its `emit` takes nothing. */
export type NoEvents = Readonly<Record<never, never>>

/** What an event subscriber receives besides the event. `Events` are the ones it can emit: its feature's, or the app's. */
export interface EventContext<Events = NoEvents> {
  /** The app's database. A `batch` or `batchWith` also writes the events the subscriber has emitted so far. */
  db: DatabaseAdapter
  identity: Identity
  /** Who can see the app's subjects, such as for checking who an event may reach. */
  subjects: Subjects
  /**
   * Emits one of the subscriber's own events, delivered after the one it handles, with its actor, author and `silent`.
   * Those of `scheduled` have no actor, and no author unless `options` names one.
   */
  emit<const Type extends keyof Events & string>(type: Type, data: EventData<Events[Type]>, options?: EmitOptions): void
  /**
   * Keeps work running after the handler is done, such as a request to a slow server, so it doesn't hold up the others.
   * A failure goes to the app's `onError`, and the event isn't tried again for it. `undefined` when the platform, or
   * the server code that delivers the event, gave no `waitUntil`, so wait for the work then.
   */
  waitUntil: ((promise: Promise<unknown>) => void) | undefined
  /**
   * Whether to start more of a long job. It's `false` once the run has gone on for 30 seconds, or has made about half of
   * the queries that the database allows. Do at least one part, and leave what's left for the next run, such as with an
   * event that's `later`.
   */
  canStart: () => boolean
  /**
   * Records a piece of the feature's own work in the app's telemetry, such as a request to another server, and returns what
   * the work does. `measure("send", work)` in webhooks is called `webhooks.send` there.
   */
  measure: Measure
}

/** What a feature's `scheduled` receives. */
export interface ScheduledContext<Events = NoEvents> extends EventContext<Events> {
  /** Reports an error the work recovered from, such as one of many items that failed, to the app's `onError`. */
  reportError(error: unknown): void
}

/** A feature's own work in each `app.deliverEvents()`. `hasMore` says whether there's more to do now. */
export type ScheduledWork<Events = NoEvents> = {
  // A method, so a feature's own events fit where those of any feature do.
  run(context: ScheduledContext<Events>): void | { hasMore: boolean } | Promise<void | { hasMore: boolean }>
}["run"]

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
export type EventHandler<Data = unknown, Events = NoEvents> = {
  // A method, so a subscriber may type the event's data more narrowly than `unknown`.
  handle(event: BetterAppsEvent<Data>, context: EventContext<Events>): void | Promise<void>
}["handle"]

/**
 * Handlers for some of one feature's events, each with its event's data typed. It takes the type that the feature
 * exports for its events' data, such as `{ … } satisfies EventHandlers<DomainsEventData>`. Handlers that emit also give
 * the type of their own feature's events, as in `EventHandlers<DomainsEventData, typeof events>`.
 */
export type EventHandlers<Data, Events = NoEvents> = {
  readonly [Type in keyof Data]?: EventHandler<Data[Type], Events> | undefined
}

/** The model of the core's table of events, `btap_event`, which holds events until every subscriber has handled them. */
export const eventModel = "event"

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
      /** After a partial delivery, only these handlers still need the event. */
      retryFor: { type: "json", required: false },
      lastError: { type: "string", required: false }
    },
    indexes: [{ fields: ["availableAt"] }]
  }
}
