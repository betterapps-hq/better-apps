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

[Receiving](receiving.md) has examples with `sources`. [Queues](queues.md) has what `queues` takes.

## The type

```ts
import type { QueueAdapter, WebhookDestination } from "@better-apps/webhooks"
import type { SourceDefinition } from "@better-apps/webhooks/sources"
import type { Actor, BetterAppsEvent, StandardSchemaV1 } from "better-apps"

/** How webhooks is set up in an app. */
export type WebhooksOptions = {
  /**
   * What secrets and tokens are encrypted with in the database: at least 32 characters that only the server knows. With
   * a list, the first encrypts, and all of them can read what they stored.
   */
  encryptionKey: string | readonly [string, ...string[]]

  /**
   * Who manages an organization's destinations and connections, and reads their logs. People with the role owner or
   * admin, by default.
   */
  canManage?: (args: { actor: Actor; orgId: string | null }) => boolean | Promise<boolean>
  /**
   * Which events a destination can choose. All that can leave the app except `link.clicked`, by default. `feature` is
   * `app` for the app's own.
   */
  isOffered?: (args: { feature: string; type: string }) => boolean
  /** What the app keeps with a destination, checked by its own schema. Nothing, by default. */
  metadata?: StandardSchemaV1<unknown, Record<string, unknown>>
  /** Whether a destination gets an event that it chose. It does, by default. */
  canReceive?: (args: { destination: WebhookDestination; event: OutgoingEvent }) => boolean | Promise<boolean>
  /** What's sent as an event's `data`. The event's own data, by default. */
  transform?: (args: { event: OutgoingEvent }) => unknown

  /** The kinds of queue that customers can choose. None, by default. */
  queues?: readonly QueueAdapter[]

  /** What sends webhooks to the app, by a name that's part of its address. None, by default. */
  sources?: Readonly<Record<string, SourceDefinition>>
  /** Who reads what came in for all sources and connections, and handles it again. Only server code, by default. */
  canManageSources?: (args: { actor: Actor }) => boolean | Promise<boolean>

  /** The waits after each failed try, in seconds. Thirty seconds up to 36 hours, by default. */
  retryDelays?: readonly number[]
  /** How many days a destination can accept nothing before it's paused. 3 by default, and `false` for never. */
  pauseAfterDays?: number | false
  /** How long a receiver has to answer, in seconds, up to 300. 15, by default. */
  timeoutSeconds?: number
  /** How long an event and its log are kept, in days, and also what came in. 30, by default. */
  retentionDays?: number
  /**
   * The most destinations an organization can add, and the most connections. 10 of each, by default. An app where each
   * form or project has webhooks of its own sets more.
   */
  maxPerOrg?: number
  /** The most requests that are open at the same time, in a run and for first tries. 6 on Workers and 50 elsewhere. */
  maxConcurrentSends?: number

  /** Where the addresses for senders are. `/api/apps/webhooks` by default; follow the app's `basePath`. */
  path?: string
  /** Lets destinations be on this computer or its network. For development, never in production. */
  allowLocalAddresses?: boolean
  /** Makes the requests. It's needed on a platform that's neither Node nor Workers. */
  send?: SendWebhook
}

/** An event, as `canReceive` and `transform` get it: without the fields that never leave the app. */
export type OutgoingEvent = BetterAppsEvent & {
  orgId: string | null
  /** The records it's about, such as an answer and its form. */
  subjects: readonly { subjectType: string; subjectId: string }[]
}

/** What came back. `retryAfter` is in seconds. */
export type SendResult = { statusCode: number; body: string; retryAfter: number | null }

/** Makes one request, without following redirects or connecting to a private address. */
export type SendWebhook = (request: {
  url: string
  headers: Readonly<Record<string, string>>
  body: string
  timeoutMs: number
  /** How much of the answer to read. The rest is left out. */
  maxAnswerBytes: number
}) => Promise<SendResult>
```

And what a source takes, such as `stripe({ … })`:

```ts
/** What every kind of source takes. `Payload` is what the sender sends. */
export type SourceOptions<Payload = unknown> = {
  /** The types to take. Others are answered 200 and not kept. All of them, by default. */
  events?: readonly [string, ...string[]]
  /** What the app does with one. It's tried again when it throws. */
  handle?: (args: {
    event: ReceivedEvent & { payload: Payload }
    db: DatabaseAdapter
    /** Says when its 5 minutes are over, such as for `fetch`. */
    signal: AbortSignal
  }) => unknown
  /** Lets destinations choose these events, as `<source>.<type>`. It needs `events`. */
  forward?: boolean
  /** The most a request can hold, in bytes. 1 MB, by default. */
  maxBodySize?: number
} & (
  | {
      /** What its requests are signed with. With a list, any of them counts. */
      secret: string | readonly [string, ...string[]]
      connections?: undefined
      /** Whose destinations can get an event. `forward` needs it. */
      getOrgId?: (args: {
        event: ReceivedEvent & { payload: Payload }
        db: DatabaseAdapter
      }) => string | null | Promise<string | null>
      maxPerHour?: undefined
    }
  | {
      /** Lets organizations connect one of their own, each with a secret of its own. */
      connections: true
      /** The most that one connection can send in an hour. 10,000, by default. */
      maxPerHour?: number
      secret?: undefined
      getOrgId?: undefined
    }
)
```

`ReceivedEvent` is on [the API page](api.md#what-comes-back), as the log shows it.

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

### `metadata`

What the app itself wants to know about a destination, such as [which form it's for](spec.md#a-webhook-for-one-form).
Webhooks keeps it, gives it back and hands it to `canReceive`. It never acts on it, and no receiver gets it.

- **The schema checks it in `create` and `update`**, from the browser and from server code, and gives it its type
  everywhere. `create` also checks it when it's left out. So an app where each webhook is for one form asks for a
  `formId`, and nobody adds one for all of them by mistake.
- **Without a schema, it's `null`**, and passing any is `INVALID_INPUT`. It's also `null` for a destination from before
  the app had one.
- **It's JSON of up to 4 KB.** Everyone who manages destinations can read it, so it isn't a place for secrets.
- **Whoever [can manage](spec.md#who-can-do-what) destinations can change it.** So it says what a receiver gets. It
  doesn't keep anything from the organization's own managers.
- **`update` replaces all of it, for what happens from then on**, as with `events`. What already waits is still sent,
  and the log stays. For another form, add another destination, so its log is about one form.
- **`list({ metadata: { formId } })` finds the ones with that value.** It compares text, numbers, and yes or no, and a
  list finds any of its values, as in [scheduling](../../scheduling/docs/spec.md).

### `canReceive`

It's asked for each destination that chose the event, when the event happens. When it says no, there's no delivery, so
it isn't in the log either. "Send a test" and "Send again" don't ask it: a test is made up, and a delivery that's sent
again was allowed when it happened. An organization with 500 destinations for an event is 500 questions, so it answers
from what it's given and doesn't look anything up. When it throws, nothing is sent, and core hands the event over again
a bit later. It can only leave out more: a [restricted](spec.md#restricted-events) event isn't sent, whatever it says.
An app that keeps invoices about salaries away from its customers' systems:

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

### `canManageSources`

The log of the app's own Stripe account has every customer's payments, so an admin of one of those customers must not
see it. In most apps those admins are the only ones with a role that sounds right. So nobody sees that log until the app
says who, such as its own team:

```ts
canManageSources: ({ actor }) => actor.roles.includes("staff")
```

They also see what came in for every customer's connection, since they're who can fix the code that handles it. A
customer's own admins see their own connections with `canManage`, and need nothing from this one.

### `retryDelays` and `pauseAfterDays`

`[30, 300, 3600, 10800, 28800, 86400, 129600]` is 8 tries over 3 days. With `[]`, each event is tried once.

The two are about different things: how often one event is tried, and when a destination that accepts nothing is
[paused](spec.md#when-a-receiver-doesnt-answer).

- **With `pauseAfterDays: false`** it's never paused, and each event is `failed` after its last try. When hundreds wait
  for a receiver that's down, that takes longer than 3 days, since they're tried one at a time.
- **With tries that end before `pauseAfterDays`**, such as 5 in one day, events become `failed` while their receiver is
  down, before it's paused.

The log has to be kept for as long as both take. The app doesn't start with a `retentionDays` that's shorter than
`pauseAfterDays`, or than all of `retryDelays` together, each a tenth longer. A receiver that asks for more time with
`Retry-After` gets less of it when its event would be deleted before the last try. With `sources` it's at least 4, since
a sender can repeat an event for 3 days, and one that's no longer in the log looks new.

`retryDelays` is about what's sent. What comes in has [times of its own](receiving.md#what-happens-to-a-request).

### `maxConcurrentSends`

It counts for one run of the scheduled job, and apart from that for all first tries in one process. A run holds at most
half for destinations that are failing, and one destination gets at most half of the first tries. What doesn't fit is
for the job. On Workers, 6 is the most that can wait for an answer at the same time, so more doesn't help there.

### `send`

On Node and Workers, webhooks makes its own requests, with [the checks](spec.md#where-requests-can-go) that fit each.
Anywhere else the app doesn't start until it passes a `send`, since a plain `fetch` would connect to private addresses.
It throws when there's no answer.

An app on Node or Workers can pass one too, such as to send everything through a proxy with a fixed address. The proxy
then has to refuse private addresses itself, as [Smokescreen](https://github.com/stripe/smokescreen) does.

### `path`

Core doesn't tell a feature where the app put its API. So an app that sets `basePath` in `createBetterApps` sets `path`
to that with `/webhooks` after it, or the addresses it shows are wrong. Attachments has the same option.

## What isn't an option

- **Whether a restricted event is sent.** It never is.
- **The signature and the headers.** Every Standard Webhooks library checks them as they are.
- **The longest answer that's kept**, which is 1 KB. Of a queue's service, webhooks reads 64 KB and still keeps 1 KB.
- **How old a signed request can be**, which is 5 minutes. Stripe and Standard Webhooks both advise that.
- **How long and how often `handle` runs again**, which is after up to an hour each time, for 3 days, with 5 minutes for
  each try.
- **How long two secrets work together.** Whoever rotates one says so with `keepPreviousHours`.
