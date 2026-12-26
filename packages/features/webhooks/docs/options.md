# Webhooks options

Everything an app can pass to `webhooks({ … })`. Only `encryptionKey` is required.

## An example

An app with queues, its own rules and a shorter log:

```ts
export const appWebhooks = webhooks({
  encryptionKey: env.WEBHOOKS_KEY,
  canManage: ({ actor }) => actor.roles.includes("developer"),
  canReceive: ({ event }) => !event.isRestricted && event.type !== "domain.added",
  isOffered: ({ type }) => type !== "link.clicked",
  queues: { warehouse: cloudflareQueue({ queue: env.WAREHOUSE }) },
  retentionDays: 14,
  maxPerOrg: 3
})
```

## The type

```ts
import type { Actor, BetterAppsEvent, QueueAdapter } from "better-apps"

/** How webhooks is set up in an app. */
export type WebhooksOptions = {
  /**
   * What secrets are encrypted with in the database: at least 32 characters that only the server knows. With a list,
   * the first encrypts, and all of them can read what they stored.
   */
  encryptionKey: string | readonly [string, ...string[]]

  /** Who manages an organization's endpoints and reads their log. People with the role owner or admin, by default. */
  canManage?: (args: { actor: Actor; orgId: string | null }) => boolean | Promise<boolean>
  /** Whether an endpoint gets an event that it chose. Not when the event is restricted, by default. */
  canReceive?: (args: { endpoint: WebhookEndpoint; event: OutgoingEvent }) => boolean | Promise<boolean>
  /** Which events an endpoint can choose. All that say which organization they're about, by default. */
  isOffered?: (args: { feature: string; type: string }) => boolean
  /** What's sent as an event's `data`. The event's own data, by default. */
  transform?: (args: { event: OutgoingEvent }) => unknown

  /** The app's queues, by the name that `create` takes. None, by default. */
  queues?: Readonly<Record<string, QueueAdapter>>

  /** The waits after each failed try, in seconds. Thirty seconds up to 36 hours, by default. */
  retryDelays?: readonly number[]
  /** How long a receiver has to answer, in seconds. 15, by default. */
  timeoutSeconds?: number
  /** How long an event and its log are kept, in days. 30, by default. */
  retentionDays?: number
  /** The most endpoints an organization can add. 10, by default. */
  maxPerOrg?: number
  /** The most requests a run makes at the same time. 6 on Workers and 50 elsewhere, by default. */
  maxConcurrentSends?: number

  /** Lets endpoints be on this computer or its network, for development. False, by default. */
  allowLocalAddresses?: boolean
  /** Makes the requests, on a platform that's neither Node nor Workers. */
  send?: SendWebhook
}

/** An event, as `canReceive` and `transform` get it. */
export type OutgoingEvent = BetterAppsEvent & { orgId: string | null; isRestricted: boolean }

/** Makes one request, without following redirects or connecting to a private address. */
export type SendWebhook = (request: {
  url: string
  headers: Readonly<Record<string, string>>
  body: string
  timeoutMs: number
}) => Promise<{ statusCode: number; body: string; retryAfter: number | null }>
```

## More about some of them

### `encryptionKey`

A receiver trusts whoever has its secret. Someone who gets a copy of the database, such as an old backup, could
otherwise send orders to every customer's system in the app's name. The secrets can't be hashed like passwords, since
the app needs them to sign.

To replace the key, put the new one first: `[env.WEBHOOKS_KEY, env.OLD_WEBHOOKS_KEY]`. The old one can go once every
secret that was made with it has been replaced. An endpoint whose secret can't be read any more is `paused`, and the app
gets `endpoint.paused`, so nothing is sent unsigned.

### `canReceive`

It's asked for each endpoint that chose the event, when the event happens. When it says no, there's no delivery, so it
isn't in the log either. An app that lets restricted events go to its own systems, and never to a customer's:

```ts
canReceive: ({ endpoint, event }) => !event.isRestricted || endpoint.allOrgs
```

### `transform`

It runs once for each event, before it's saved. So the log shows exactly what was sent, and every try sends the same.

```ts
transform: ({ event }) => (event.type === "booking.confirmed" ? toPublicBooking(event.data) : event.data)
```

- When it throws, core hands the event over again a bit later, as with any handler that throws.
- It gets the event and not the endpoint, since an event is saved once for all its endpoints.
- An attachment's event has the `storageKey` of its file. Nobody can open a file with it, but an app that would rather
  not show it leaves it out here.

### `retryDelays`

`[30, 300, 3600, 10800, 28800, 86400, 129600]` is 8 tries over 3 days. Their sum is also how long an endpoint can accept
nothing before it's [paused](spec.md#when-a-receiver-doesnt-answer). With `[]`, each event is tried once, and an
endpoint is paused when its first one fails.

### `maxConcurrentSends`

A run holds at most half of these for endpoints that are failing. On Workers, 6 is the most that can wait for an answer
at the same time, so more doesn't help there.

### `send`

On Node and Workers, webhooks makes its own requests, with [the checks](spec.md#where-requests-can-go) that fit each.
Anywhere else it refuses to start until the app passes a `send`, since a plain `fetch` would connect to private
addresses. It throws when there's no answer.

## What isn't an option

- **The signature and the headers.** Every Standard Webhooks library checks them as they are.
- **The longest answer that's kept**, which is 1 KB.
- **How long two secrets work together.** Whoever replaces one says so with `keepPreviousHours`.
- **Who may use a queue.** It's always the app's own code.
