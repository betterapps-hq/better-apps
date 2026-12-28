// The events an app can send, worked out from the app's own type.
import type { BetterApp, OrgEventDefinition } from "better-apps"
import type { Serialized } from "better-apps/client"
import type { Forwarded } from "./defineSource.js"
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

/** A sender's own name for something, as destinations know it: all event names have dots, so a `/` becomes one. */
type Dotted<Type extends string> = Type extends `${infer Start}/${infer Rest}` ? `${Start}.${Dotted<Rest>}` : Type

/** Each thing that a source hands on, by its own name. */
type SentOn<App, Name extends string, Sent> = Sent extends Forwarded
  ? { [Type in Sent["type"]]: WebhookEvent<`${Name}.${Dotted<Type>}`, SentData<App, Sent["payload"]>> }[Sent["type"]]
  : never

/** What the app's sources hand on. An app that isn't known by its own type could have any, so it has none here. */
type ForwardedOf<App> =
  OptionsOf<App> extends { sources: infer Sources }
    ? string extends keyof Sources
      ? never
      : {
          [Name in keyof Sources & string]: Sources[Name] extends { sent?: infer Sent }
            ? SentOn<App, Name, NonNullable<Sent>>
            : never
        }[keyof Sources & string]
    : never

/** The names of the sources that customers can connect, for `createConnection`. Pass `typeof app`. */
export type ConnectableSourceName<App> =
  OptionsOf<App> extends { sources: infer Sources }
    ? {
        [Name in keyof Sources & string]: Sources[Name] extends { hasConnections: true } ? Name : never
      }[keyof Sources & string]
    : never

type OfferedEventOf<App> = EventsOf<FeaturesOf<App>, App> | EventsOf<OwnOf<App>, App> | ForwardedOf<App>

/** Each event an app can send, as a receiver gets it, with the one that only tries an address out. Pass `typeof app`. */
export type WebhookEventOf<App> = OfferedEventOf<App> | WebhookEvent<"webhook.test", Record<string, never>>

/** The names a destination can choose from, with `*` for all of them. Pass `typeof app`. */
export type WebhookEventType<App> = OfferedEventOf<App>["type"] | "*"
