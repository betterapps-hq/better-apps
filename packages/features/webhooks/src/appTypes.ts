// The events an app can send, worked out from the app's own type.
import type { BetterApp, OrgEventDefinition } from "better-apps"
import type { Serialized } from "better-apps/client"
import type { WebhookEvent } from "./verify.js"

type FeaturesOf<App> = App extends BetterApp<infer Features, infer _Events> ? Features[number] : never
/** The app's own events, in the shape of a feature's. */
type OwnOf<App> = App extends BetterApp<infer _Features, infer Events> ? { events: Events } : never

type OptionsOf<App> = Extract<FeaturesOf<App>, { id: "webhooks" }> extends { options: infer Options } ? Options : never

/** What arrives as an event's `data`: what the app's `transform` returns, or else the event's own. */
type SentData<App, Data> =
  OptionsOf<App> extends { transform: infer Transform } ? SentBy<Transform, Data> : Serialized<Data>
type SentBy<Transform, Data> = Transform extends () => infer Sent ? Serialized<Awaited<Sent>> : Serialized<Data>

type EventsOf<Source, App> = Source extends { events: infer Events }
  ? {
      [Type in keyof Events & string]: Events[Type] extends OrgEventDefinition<infer Data>
        ? WebhookEvent<Type, SentData<App, Data>>
        : never
    }[keyof Events & string]
  : never

type OfferedEventOf<App> = EventsOf<FeaturesOf<App>, App> | EventsOf<OwnOf<App>, App>

/** Each event an app can send, as a receiver gets it, with the one that only tries an address out. Pass `typeof app`. */
export type WebhookEventOf<App> = OfferedEventOf<App> | WebhookEvent<"webhook.test", Record<string, never>>

/** The names a destination can choose from, with `*` for all of them. Pass `typeof app`. */
export type WebhookEventType<App> = OfferedEventOf<App>["type"] | "*"
