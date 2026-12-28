import type { ActionDefinition } from "./action.js"
import type { EventDefinition } from "./events.js"
import type { BetterAppsFeature } from "./feature.js"
import type { RouteDefinition } from "./route.js"
import type { StandardSchemaV1 } from "./standard-schema.js"

type DeclaredEvents = Readonly<Record<string, EventDefinition>>

/**
 * What declares the parts of a feature that emits `Events`. Each part is checked against them where it's declared. Its
 * own type leaves them out, so a feature's types don't repeat every event for every action.
 */
export interface FeatureSetup<Events extends DeclaredEvents> {
  /** Declares an action whose `emit` takes the feature's events. */
  defineAction<
    Schema extends StandardSchemaV1 | undefined = undefined,
    Output = unknown,
    const ServerOnly extends boolean = false
  >(
    action: ActionDefinition<Schema, Output, Events> & { serverOnly?: ServerOnly | undefined }
  ): ActionDefinition<Schema, Output> & { serverOnly?: ServerOnly | undefined }
  /** Declares a route whose `emit` takes the feature's events. */
  defineRoute(route: RouteDefinition<Events>): RouteDefinition
  /** Declares the feature, with the events given to `setupFeature`. */
  defineFeature<const Feature extends Omit<BetterAppsFeature<Events>, "events"> & { events?: never }>(
    feature: Feature
  ): Feature & { events: Events }
}

/**
 * Starts a feature that emits events. Its events are listed once, here, and `emit` takes only those, each with its own
 * data, in the actions, routes and event handlers declared with what this returns.
 */
export function setupFeature<const Events extends DeclaredEvents>({
  events
}: {
  events: Events
}): FeatureSetup<Events> {
  return {
    defineAction: (action) => action,
    defineRoute: (route) => route,
    defineFeature: (feature) => ({ ...feature, events })
  }
}
