import type { ApiCallOptions } from "./app.js"
import type { Serialized } from "./client.js"
import type { BetterAppsEvent, EmitOptions, EventContext, EventDefinition } from "./events.js"
import type { BetterAppsFeature } from "./feature.js"
import type { Author } from "./identity.js"

/** What the app's own events are under, where a feature's are under its id. No feature can have it as its id. */
export const appId = "app"

/** The events of the app's own code, keyed by type, such as `invoice.paid`. Declare each with `defineEvent`. */
export type AppEvents = Readonly<Record<string, EventDefinition>>

/** The data an event is declared with. */
export type EventData<Definition> = Definition extends EventDefinition<infer Data> ? Data : unknown

/** Options for `app.emit`: what `app.api` calls and a feature's `emit` take, and what the event is saved with. */
export type AppEmitOptions = Omit<ApiCallOptions, "author" | "request" | "waitUntil"> &
  Omit<EmitOptions, "author"> & {
    /**
     * Who did what the event says, when it isn't the actor, such as a guest or a system job. `null` names nobody: the
     * event has no author and no actor.
     */
    author?: Author | null | undefined
  } & (
    | {
        /**
         * The app's own writes, saved in one atomic unit with the event, such as `[db.update(invoices).set(…)]`. They're
         * inserts, updates and deletes of the database adapter's ORM that nothing has awaited. When the first changes no
         * row, nothing is saved and `app.emit` returns `false`.
         */
        batch?: readonly [PromiseLike<unknown>, ...PromiseLike<unknown>[]] | undefined
        tx?: undefined
        /** The request that led to the event. The identity adapter reads the actor from it. */
        request?: Request | undefined
        /** Keeps event delivery running after `app.emit` returns. Without it, `app.emit` waits for delivery. */
        waitUntil?: ((promise: Promise<unknown>) => void) | undefined
      }
    | {
        /**
         * The app's own open transaction, as its ORM hands it over. The event is saved in it, so it's undone with it, and
         * delivered by the next `app.deliverEvents()`, since only the app knows when the transaction is done.
         */
        tx: object
        batch?: undefined
        /** Not with `tx`: reading the actor could wait for the transaction. Read it before, and pass `actor`. */
        request?: undefined
        /** Not with `tx`, which delivers nothing yet. */
        waitUntil?: undefined
      }
  )

/** Sends one of the app's own events. */
export type AppEmit<Events extends AppEvents> = <const Type extends keyof Events & string>(
  type: Type,
  data: EventData<Events[Type]>,
  options?: AppEmitOptions
) => Promise<boolean>

/** The app's own events, as subscribers receive them. Their data was JSON, so its dates are text. */
export type AppEvent<Events extends AppEvents> = {
  [Type in keyof Events & string]: BetterAppsEvent<Serialized<EventData<Events[Type]>>> & {
    feature: "app"
    type: Type
  }
}[keyof Events & string]

/** What the app's own event handlers receive besides the event. */
export interface AppEventContext<Events extends AppEvents = AppEvents> extends Omit<EventContext, "emit"> {
  /** Emits one of the app's own events, delivered after this one, with its actor, author and `silent`. */
  emit<const Type extends keyof Events & string>(type: Type, data: EventData<Events[Type]>, options?: EmitOptions): void
}

type Handler<Data, Own extends AppEvents> = {
  // A method, so a handler may type the event's data more narrowly.
  handle(event: BetterAppsEvent<Data>, context: AppEventContext<Own>): void | Promise<void>
}["handle"]

type HandlersOf<Events, Own extends AppEvents> = {
  readonly [Type in keyof Events]?: Handler<Serialized<EventData<Events[Type]>>, Own> | undefined
}

type EventsOf<Feature> = Feature extends { events: infer Events } ? Events : Record<never, never>

/** The app's handlers for its features' events, keyed by feature id, then event type, and for its own, under `app`. */
export type AppEventHandlers<Features extends readonly BetterAppsFeature[], Events extends AppEvents> = {
  readonly [Id in Features[number]["id"]]?:
    | HandlersOf<EventsOf<Extract<Features[number], { id: Id }>>, Events>
    | undefined
} & { readonly app?: HandlersOf<Events, Events> | undefined }
