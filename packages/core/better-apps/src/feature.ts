import type { FeatureSchema } from "@better-apps/core"
import type { ActionDefinition } from "./action"
import type { Capability } from "./deployment"
import type { EventDefinition, EventHandler, NoEvents, OnAny, ScheduledWork } from "./events"
import type { FeatureHttp } from "./http"
import type { RouteDefinition } from "./route"
import type { StandardSchemaV1 } from "./standard-schema"
import type { SubjectDefinition, SubjectGrants } from "./subjects"

/** An app feature, such as comments or audit history: its tables, actions and events. */
export interface BetterAppsFeature<Events = NoEvents> {
  /** Unique feature identifier, such as `comments`. It names the feature's actions in `app.api` and the handler's URLs. */
  id: string
  /** Managed resources used by this configuration of the feature. */
  requires?: readonly Capability[] | undefined
  /** Tables the feature stores. Omit it for features that keep no data in the database. */
  schema?: FeatureSchema | undefined
  /** Ordered, immutable SQL versions for managed databases. Overrides the generated initial schema for that engine. */
  migrations?: { postgres?: readonly string[]; sqlite?: readonly string[] } | undefined
  /** Server functions, keyed by name. Declare each with `defineAction` to keep its types. */
  actions?: Readonly<Record<string, ActionDefinition<StandardSchemaV1 | undefined, unknown, Events>>> | undefined
  /**
   * The method and path of each action's call, keyed by action name, such as `GET /events/:eventId`. Keep it in a
   * module without server code, since the browser's client takes it too. Every action that isn't `serverOnly` needs
   * one.
   */
  http?: FeatureHttp | undefined
  /**
   * Events the feature emits, keyed by type, such as `comment.created`. Declare each with `defineEvent`, and give them to
   * `setupFeature`, which types `emit` by them.
   */
  events?: Readonly<Record<string, EventDefinition>> | undefined
  /**
   * Handlers for other features' events, keyed by the emitting feature's id, then the event type. Check each feature's
   * handlers with `satisfies EventHandlers<…>`, which types their events' data. One that's `undefined` is left out.
   */
  on?:
    | Readonly<Record<string, Readonly<Record<string, EventHandler<unknown, Events> | undefined>> | undefined>>
    | undefined
  /**
   * Hears every event that says which organization it's about, whatever feature declares it, and the app's own. Two of
   * them can't have the same name then.
   */
  onAny?: OnAny<Events> | undefined
  /**
   * The feature's own due work, such as retries, done in each `app.deliverEvents()` after the events, also when nobody
   * listens to any. It does one part at a time: while it returns `{ hasMore: true }`, it's called again in the same run,
   * after the events of that part were handled, as long as `context.canStart()`. A failure goes to the app's `onError`.
   */
  scheduled?: ScheduledWork<Events> | undefined
  /**
   * Subject types for the feature's own records, keyed by name, such as `comments.comment`, so other features can
   * attach to them with the same access rules.
   */
  subjects?: Readonly<Record<string, SubjectDefinition>> | undefined
  /** Subject types the feature works with. Creating the app fails when neither the app nor a feature declares one. */
  usesSubjects?: readonly string[] | undefined
  /**
   * Public pages and endpoints `app.handler` serves outside the action URLs, keyed by name, such as a short link's
   * redirect at `/s/:code`. Declare each with `defineRoute`.
   */
  routes?: Readonly<Record<string, RouteDefinition<Events>>> | undefined
  /**
   * What requests carry besides the app's rules, such as a share link a visitor opened. A share lets its visitor see the
   * record, and tells the app's other rules what was shared and with whom.
   */
  grants?: SubjectGrants | undefined
  /** The feature's configuration, kept for inference and for other features to read. */
  options?: unknown
}

/**
 * Declares a feature and keeps its literal types for inference. One that emits events is declared with `setupFeature`
 * instead.
 */
export function defineFeature<const Feature extends BetterAppsFeature>(feature: Feature): Feature {
  return feature
}
