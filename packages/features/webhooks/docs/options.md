# Webhooks options

Everything an app can pass to `webhooks({ … })`. Only `encryptionKey` is required.

## An example

An app that offers queues, has its own rules and keeps a shorter log:

```ts
export const appWebhooks = webhooks({
  encryptionKey: env.WEBHOOKS_KEY,
  canManage: ({ actor }) => actor.roles.includes("developer"),
  isOffered: ({ type }) => type !== "link.clicked" && type !== "domain.added",
  queues: [cloudflareQueues()],
  retentionDays: 14,
  maxPerOrg: 3
})
```

## The type

```ts
import type { QueueAdapter, WebhookDestination } from "@better-apps/webhooks"
import type { Actor, BetterAppsEvent } from "better-apps"

/** How webhooks is set up in an app. */
export type WebhooksOptions = {
  /**
   * What secrets and tokens are encrypted with in the database: at least 32 characters that only the server knows. With
   * a list, the first encrypts, and all of them can read what they stored.
   */
  encryptionKey: string | readonly [string, ...string[]]

  /** Who manages an organization's destinations and reads their log. People with the role owner or admin, by default. */
  canManage?: (args: { actor: Actor; orgId: string | null }) => boolean | Promise<boolean>
  /** Which events a destination can choose. All that can leave the app except `link.clicked`, by default. */
  isOffered?: (args: { feature: string; type: string }) => boolean
  /** Whether a destination gets an event that it chose. It does, by default. */
  canReceive?: (args: { destination: WebhookDestination; event: OutgoingEvent }) => boolean | Promise<boolean>
  /** What's sent as an event's `data`. The event's own data, by default. */
  transform?: (args: { event: OutgoingEvent }) => unknown

  /** The kinds of queue that customers can choose. None, by default. */
  queues?: readonly QueueAdapter[]

  /** The waits after each failed try, in seconds. Thirty seconds up to 36 hours, by default. */
  retryDelays?: readonly number[]
  /** How many days a destination can accept nothing before it's paused. 3 by default, and `false` for never. */
  pauseAfterDays?: number | false
  /** How long a receiver has to answer, in seconds. 15, by default. */
  timeoutSeconds?: number
  /** How long an event and its log are kept, in days. 30, by default. */
  retentionDays?: number
  /** The most destinations an organization can add. 10, by default. */
  maxPerOrg?: number
  /** The most requests that are open at the same time. 6 on Workers and 50 elsewhere, by default. */
  maxConcurrentSends?: number

  /** Lets destinations be on this computer or its network. For development, never in production. */
  allowLocalAddresses?: boolean
  /** Makes the requests. It's needed on a platform that's neither Node nor Workers. */
  send?: SendWebhook
}

/** An event, as `canReceive` and `transform` get it: without the fields that never leave the app. */
export type OutgoingEvent = BetterAppsEvent & { orgId: string | null }

/** What came back. `retryAfter` is in seconds. */
export type SendResult = { statusCode: number; body: string; retryAfter: number | null }

/** Makes one request, without following redirects or connecting to a private address. */
export type SendWebhook = (request: {
  url: string
  headers: Readonly<Record<string, string>>
  body: string
  timeoutMs: number
}) => Promise<SendResult>
```

## More about some of them

### `encryptionKey`

A receiver trusts whoever has its secret. Someone who gets a copy of the database, such as an old backup, could
otherwise send orders to every customer's system in the app's name, or empty their queues with the tokens. The secrets
can't be hashed like passwords, since the app needs them to sign.

`openssl rand -base64 32` makes one. To replace it:

1. Put the new one first and keep the old one: `[env.WEBHOOKS_KEY, env.OLD_WEBHOOKS_KEY]`.
2. The scheduled job stores every secret and token again with the first key, up to 500 in each run.
3. After a day, take the old one out.

When it's taken out too early, nothing is lost. What can't be read waits, `onError` says so, and it all goes out once
the old key is back.

### `isOffered`

The list of events and `["*"]` both follow it. An app that passes its own function leaves out `link.clicked` in there
too, unless it wants to offer it: anyone can open a link a million times, and each time is an event.

A destination that already chose an event which is no longer offered doesn't get it any more.

### `canReceive`

It's asked for each destination that chose the event, when the event happens. When it says no, there's no delivery, so
it isn't in the log either. It can only leave out more: a [restricted](spec.md#restricted-events) event isn't sent,
whatever it says. An app that keeps invoices about salaries away from its customers' systems:

```ts
canReceive: ({ destination, event }) => event.type !== "salary.paid" || destination.allOrgs
```

### `transform`

It runs once for each event, before it's saved. So the log shows exactly what was sent, and every try sends the same.

```ts
transform: ({ event }) =>
  event.type === "booking.confirmed"
    ? toPublicBooking(event.data as SchedulingEventData["booking.confirmed"])
    : event.data
```

- **`event.data` is `unknown`**, since a feature can't see the features next to it. So it needs the type of the event.
- It gets the event and not the destination, since an event is saved once for all its destinations.
- **Keep it small.** Standard Webhooks advises less than 20 KB, since a receiver has to take in all of it. The features'
  own data is usually far below that, but an event about hundreds of people isn't. Webhooks sets no limit for an
  address, and a queue has [one of its own](queues.md#how-webhooks-sends-to-a-queue).
- When it throws, core hands the event over again a bit later, to every handler of that event. So it shouldn't throw for
  something that stays wrong.
- An attachment's event has the `storageKey` of its file. Nobody can open a file with it, but an app that would rather
  not show it leaves it out here.

### `retryDelays` and `pauseAfterDays`

`[30, 300, 3600, 10800, 28800, 86400, 129600]` is 8 tries over 3 days. With `[]`, each event is tried once.

The two are about different things: how often one event is tried, and when a destination that accepts nothing is
[paused](spec.md#when-a-receiver-doesnt-answer).

- **With `pauseAfterDays: false`** it's never paused, and each event is `failed` after its last try. When hundreds wait
  for a receiver that's down, that takes longer than 3 days, since they're tried one at a time.
- **With tries that end before `pauseAfterDays`**, such as 5 in one day, events become `failed` while their receiver is
  down, before it's paused.

The log has to be kept for longer than both. The app doesn't start with a `retentionDays` that's shorter than all of
`retryDelays` together, or than `pauseAfterDays`.

### `maxConcurrentSends`

It counts for one run of the scheduled job, and for the first tries of one call to the app. A run holds at most half for
destinations that are failing. On Workers, 6 is the most that can wait for an answer at the same time, so more doesn't
help there.

### `send`

On Node and Workers, webhooks makes its own requests, with [the checks](spec.md#where-requests-can-go) that fit each.
Anywhere else the app doesn't start until it passes a `send`, since a plain `fetch` would connect to private addresses.
It throws when there's no answer.

An app on Node or Workers can pass one too, such as to send everything through a proxy with a fixed address. The proxy
then has to refuse private addresses itself, as [Smokescreen](https://github.com/stripe/smokescreen) does.

## What isn't an option

- **Whether a restricted event is sent.** It never is.
- **The signature and the headers.** Every Standard Webhooks library checks them as they are.
- **The longest answer that's kept**, which is 1 KB.
- **How long two secrets work together.** Whoever rotates one says so with `keepPreviousHours`.
