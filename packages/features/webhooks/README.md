# @better-apps/webhooks

Sends an app's events to other systems. Each organization adds the addresses that should hear from the app and chooses
the events for each, such as `booking.confirmed`. Webhooks signs every request as
[Standard Webhooks](https://www.standardwebhooks.com) describes, tries again when a receiver doesn't answer, and pauses
one that stays down.

It also takes in what other systems send: the app's own services, such as Stripe or GitHub, and its customers' systems,
such as a shop. It checks who sent it, saves it, and runs the app's code until that works.

The [spec](docs/spec.md) has every rule.

## Usage

```ts
import { webhooks } from "@better-apps/webhooks"
import { createBetterApps } from "better-apps"

export const app = createBetterApps({
  database,
  identity,
  features: [webhooks({ encryptionKey: env.WEBHOOKS_KEY })]
})
```

- **`encryptionKey` is at least 32 characters** that only the server knows. `openssl rand -base64 32` makes one.
- **Call `app.deliverEvents()` from a scheduled job**, such as a Worker's cron trigger every minute. It makes the later
  tries, and deletes what's too old. Pass it `waitUntil` where the platform has one.
- **On Cloudflare Workers, add `global_fetch_strictly_public`** to `compatibility_flags`. The app doesn't start without
  it, since a destination could otherwise get past Cloudflare's own checks on the app's zone.
- **Anywhere but on Node and Workers, pass a [`send`](docs/options.md#send)** that refuses private addresses.
- Run `better-apps generate` from [`@better-apps/cli`](../../tooling/cli/README.md) to add the [tables](#tables) to your
  schema.
- Call `app.api.webhooks.removeOrganization({ orgId })` until it answers `done: true` when an organization is deleted,
  `removeUser({ userId })` when a person is, and [`removeSubject`](#erasing-what-was-sent) when a record is.

An admin of an organization then adds a destination, and gets the secret that its requests are signed with:

```ts
const { destination, secret } = await client.webhooks.create({
  url: "https://orders.acme.com/hooks",
  events: ["booking.confirmed", "booking.cancelled"]
})
// Shown once. Nobody can read it again.
showSecret(secret.value)
```

A customer who prefers a queue can have events put in [one of their own](docs/queues.md), once the app offers that with
`queues`. [`@better-apps/queue-aws`](../../adapters/queue-aws/README.md) has those at Amazon,
[`@better-apps/queue-azure`](../../adapters/queue-azure/README.md) those at Azure, and
[`@better-apps/queue-cloudflare`](../../adapters/queue-cloudflare/README.md) those at Cloudflare.

The calls have addresses of their own, so the app's client gets their list once:
`createBetterAppsClient<typeof app>({ http: { webhooks: webhooksHttp } })`, with `webhooksHttp` from
`@better-apps/webhooks/http`.

## Which events are sent

- **What the features and the app say belongs to an organization** goes to that organization's destinations.
  `listEventTypes` lists those that can be chosen, and `["*"]` stands for all of them. `link.clicked` is left out unless
  [`isOffered`](docs/options.md#isoffered) offers it.
- **An event of the app's own** can be chosen once it says
  [which organization it's about](../../core/better-apps/README.md#which-organization-an-event-is-about).
- **A [restricted](docs/spec.md#restricted-events) event is never sent**, such as a comment in a thread for staff.
- **Silent changes aren't sent**, such as those of an import.
- **`canReceive` can leave out more**, for each destination. It can compare the event with the destination's
  [`metadata`](docs/spec.md#a-webhook-for-one-form), such as the form it's for.
- **An event can arrive twice, or after a later one.** Its `id` is the same each time.

[What's sent](docs/spec.md#whats-sent) shows a request.

## When a receiver doesn't answer

- **Only an answer from 200 to 299 within 15 seconds counts.** Redirects aren't followed.
- **One event is tried 8 times over 3 days.** After that it's `failed`, and the app gets `delivery.failed`.
- **A receiver that has accepted nothing for 5 minutes gets one event at a time.** Once it accepts one, everything that
  waits is sent.
- **After an hour the app gets `destination.failing`**, and after 3 days the destination is `paused`. Its events wait
  until someone turns it on again.
- **An answer of `410 Gone` disables a destination** at once.

`retryDelays`, `pauseAfterDays` and `timeoutSeconds` change those numbers.

## The log

Every event that was sent, or still waits, is in the log of its destination for 30 days, with each attempt and the start
of what came back.

```ts
const { deliveries } = await client.webhooks.listDeliveries({ destinationId, status: ["failed"] })
const { delivery } = await client.webhooks.getDelivery({ deliveryId: deliveries[0].id })
showBody(delivery.payload)
```

- **`delivery.event.subjects` says which records it's about**, such as an answer and its form, when the event
  [names them](docs/spec.md#what-an-event-is-about). The app looks up what they're called.
- **`listSubjectDeliveries({ subjectType, subjectId })`** has what was sent about one record, to every destination of
  the organization. `listDeliveries` takes those two as well.
- **Each destination has a `pendingCount`, a `failedCount` and a `nextAttemptTime`**, without tests. So a page reads the
  log only when something is missing.
- **`resend` sends one delivery once more**, whatever its status, and waits for the answer. It uses up none of its
  tries.
- **`sendTest` sends a made-up event once**, with `isTest: true` in it. It's an example of the `type` you pass, or an
  empty `webhook.test`.
- **Both work while a destination is paused or disabled**, so someone can check their receiver first. It stays paused or
  disabled.
- **A receiver that refuses isn't an error.** `attempt.status` says how it went, and nothing else changes. When it
  accepts, one that was down gets everything that waits.
- **Limit how often someone can call these two**, as with other calls that make requests.

### Erasing what was sent

When somebody deletes a record, `removeSubject` deletes the events about it from every log. What still waits is never
sent:

```ts
const answer = { subjectType: "formResponse", subjectId: responseId, exceptEventId: event.id }
while (!(await app.api.webhooks.removeSubject(answer)).done);
```

Make this call while the app handles its own event for the deletion, and pass that event's id as `exceptEventId`. It
still goes out, and stays in the log. So give it only ids, and [nothing else](docs/spec.md#removing-things).

Make it before anything that can fail, such as removing files. Until then, what waits can still be sent.

## What comes in

A service that the app uses is a source, with a name, its secret and what to do with an event:

```ts
import { stripe } from "@better-apps/webhooks/sources"

webhooks({
  encryptionKey: env.WEBHOOKS_KEY,
  canManageSources: ({ actor }) => actor.roles.includes("staff"),
  sources: {
    stripe: stripe({
      secret: env.STRIPE_WEBHOOK_SECRET,
      events: ["invoice.paid"],
      handle: async ({ event }) => extendPlan(event.payload)
    })
  }
})
```

Stripe then sends to `https://app.example.com/api/apps/webhooks/sources/stripe/received-events`.

- **`stripe`, `github`, `shopify` and `standardWebhooks` check the signature** the way each sender makes it.
  [`defineSource`](docs/receiving.md#the-kinds-of-source) makes one for any other.
- **An event is saved before the sender has its answer, and `handle` runs after that.** A sender's repeats are skipped.
- **When `handle` throws, it runs again** after 30 seconds, then after longer each time, for 3 days. After that the app
  gets `receivedEvent.failed`. A `NonRetryableError` ends it at once.
- **`handle` can run twice**, such as when a server stops halfway. `event.id` is the same each time.
- **`event.payload` is `unknown`** until the source is given a type, as in `stripe<Stripe.Event>({ … })`.
- **`forward: true` lets destinations choose a source's events** too, as `stripe.invoice.paid`. `getOrgId` says whose
  destinations get one.
- **Everything that came in is in the source's log**, where `updateReceivedEvent` handles it again. Only server code
  sees it until `canManageSources` says who else can.

[Receiving](docs/receiving.md) has the answers a sender gets, the limits and how to try it out.

### Systems of the app's customers

With `connections: true`, each organization connects one of its own, such as its shop. The secret is then the
organization's, not the app's:

```ts
import { NonRetryableError, shopify } from "@better-apps/webhooks/sources"

const shops = shopify({
  connections: true,
  events: ["orders/create"],
  handle: async ({ event }) => {
    const known = await addOrder({ orgId: event.orgId, order: event.payload })
    if (!known) throw new NonRetryableError("Unknown product")
  }
})
```

It goes in `sources`, next to `stripe`. An admin of an organization then connects their shop, enters the address there,
and pastes the secret that the shop shows:

```ts
const { connection } = await client.webhooks.createConnection({ source: "shops" })
showAddress(connection.path)
await client.webhooks.addConnectionSecret({ connectionId: connection.id, secret })
```

- **`event.orgId` comes from the connection, never from what was sent.** So a secret only reaches the organization that
  it's from.
- **The admin sees what came in**, and handles it again once they've fixed it. They read what a `NonRetryableError`
  says, and for any other error only that the app couldn't handle it.
- **`lastRefusal` says why something was refused**, such as `WRONG_SIGNATURE`.
- **A sender such as GitHub asks for a secret.** Then `createConnection` makes one and returns it, this one time.
- **A connection that sends more than `maxPerHour`**, 10,000 by default, is refused for a while, and the app gets
  `connection.limited`.

## In the browser

`@better-apps/webhooks/react` has hooks with no UI. Make them once, from the app's type:

```ts
import { createWebhooksRepository } from "@better-apps/webhooks/react"
import type { app } from "./server/app"

export const { useWebhookDestinations, useWebhookDestination, useWebhookDeliveries } =
  createWebhooksRepository<typeof app>().views
```

```tsx
function Destinations() {
  const { destinations, canManage, update, isPending } = useWebhookDestinations()
  if (!canManage) return null
  return destinations.map((destination) => (
    <li key={destination.id}>
      {destination.url}
      <button disabled={isPending(destination.id)} onClick={() => update(destination, { status: "paused" })}>
        Pause
      </button>
    </li>
  ))
}
```

- **The names of events are checked**, so `events: ["booking.confirm"]` doesn't compile.
- **A change returns what changed, or `null` when it was refused**, with the reason in `writeError`.
- **A new secret is only in what `create` and `rotateSecret` return.** Show it right away.
- **What's on screen loads again after each change**, and otherwise when you call `refresh`.
- **`createWebhooksClient(client).reset()` empties everything**, for when someone else signs in without a full page
  load.

`useWebhookConnections` and `useWebhookConnection` are for the page where someone connects a system of theirs.
`useWebhookSources`, `useReceivedEvents` and `useReceivedEvent` show what came in, to them and to the app's own people.
[Hooks](docs/hooks.md) has all of them, with examples. `@better-apps/webhooks/client` has the same without React.

## Options

[Options](docs/options.md) explains each of these:

- `encryptionKey` encrypts the secrets in the database. With a list, the first encrypts and all of them can read, so a
  key can be replaced.
- `canManage` says who manages an organization's destinations and connections: people with the role `owner` or `admin`,
  by default.
- `isOffered` says which events can be chosen, and `canReceive` whether a destination gets one that it chose.
- `metadata` is a schema for what the app keeps with a destination.
- `transform` makes what's sent as an event's `data`.
- `retryDelays`, `pauseAfterDays` and `timeoutSeconds` are about receivers that don't answer.
- `retentionDays` is how long an event is kept, 30 days by default.
- `sources` are what sends webhooks to the app, and `canManageSources` says who sees what came in from them.
- `path` is where the API is, for an app with a `basePath` of its own. It's in the addresses for senders.
- `maxPerOrg` is the most destinations of an organization, and the most connections, 10 of each by default.
- `maxConcurrentSends` is the most requests at the same time, 6 on Workers and 50 elsewhere.
- `allowLocalAddresses` lets destinations be on your own computer. Use it for development only.
- `send` makes the requests instead of webhooks, such as through a proxy.

## Actions

Each answers at an address under `/api/apps/webhooks`:

| Method and path                                         | Call                                                                          |
| ------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `GET /event-types`                                      | `listEventTypes()`                                                            |
| `GET /event-types/:type`                                | `getEventType({ type })`, with an example                                     |
| `GET /queue-types`                                      | `listQueueTypes()`                                                            |
| `GET /queue-types/:type`                                | `getQueueType({ type })`                                                      |
| `GET /destinations`                                     | `list({ status, metadata })`, a page at a time                                |
| `POST /destinations`                                    | `create({ url, events, description, metadata })`                              |
| `GET /destinations/:destinationId`                      | `get({ destinationId })`                                                      |
| `PATCH /destinations/:destinationId`                    | `update({ destinationId, status })` and the rest                              |
| `DELETE /destinations/:destinationId`                   | `remove({ destinationId })`                                                   |
| `GET /destinations/:destinationId/secrets`              | `listSecrets({ destinationId })`                                              |
| `POST /destinations/:destinationId/secrets`             | `rotateSecret({ destinationId })`                                             |
| `GET /destinations/:destinationId/secrets/:secretId`    | `getSecret({ destinationId, secretId })`                                      |
| `DELETE /destinations/:destinationId/secrets/:secretId` | `removeSecret({ destinationId, secretId })`                                   |
| `GET /destinations/:destinationId/deliveries`           | `listDeliveries({ destinationId, status, from, to })`, a page at a time       |
| `POST /destinations/:destinationId/deliveries`          | `sendTest({ destinationId, type })`                                           |
| `GET /deliveries`                                       | `listSubjectDeliveries({ subjectType, subjectId, status })`, a page at a time |
| `GET /deliveries/:deliveryId`                           | `getDelivery({ deliveryId })`, with what's sent                               |
| `GET /deliveries/:deliveryId/attempts`                  | `listAttempts({ deliveryId })`, a page at a time                              |
| `POST /deliveries/:deliveryId/attempts`                 | `resend({ deliveryId })`                                                      |
| `GET /deliveries/:deliveryId/attempts/:attemptId`       | `getAttempt({ deliveryId, attemptId })`                                       |
| `GET /sources`                                          | `listSources()`                                                               |
| `GET /sources/:source`                                  | `getSource({ source })`                                                       |
| `GET /sources/:source/received-events`                  | `listSourceEvents({ source, status, from, to })`, a page at a time            |
| `GET /connections`                                      | `listConnections()`, a page at a time                                         |
| `POST /connections`                                     | `createConnection({ source, description, secret })`                           |
| `GET /connections/:connectionId`                        | `getConnection({ connectionId })`                                             |
| `PATCH /connections/:connectionId`                      | `updateConnection({ connectionId, description })`                             |
| `DELETE /connections/:connectionId`                     | `removeConnection({ connectionId })`, with its log                            |
| `GET /connections/:connectionId/secrets`                | `listConnectionSecrets({ connectionId })`                                     |
| `POST /connections/:connectionId/secrets`               | `addConnectionSecret({ connectionId, secret })`                               |
| `GET /connections/:connectionId/secrets/:secretId`      | `getConnectionSecret({ connectionId, secretId })`                             |
| `DELETE /connections/:connectionId/secrets/:secretId`   | `removeConnectionSecret({ connectionId, secretId })`                          |
| `GET /connections/:connectionId/received-events`        | `listConnectionEvents({ connectionId, status })`, a page at a time            |
| `GET /received-events/:receivedEventId`                 | `getReceivedEvent({ receivedEventId })`, with what was sent                   |
| `PATCH /received-events/:receivedEventId`               | `updateReceivedEvent({ receivedEventId, status: "pending" })`                 |

- **A destination or connection that someone can't manage answers 404**, as if it weren't there, and so does everything
  in its log.
- **`update` with `status`** turns a destination on or off: `enabled`, `paused` or `disabled`. While it's paused, its
  events wait. While it's disabled, it gets none, and what waited becomes `failed`.
- **`rotateSecret` and `addConnectionSecret` let the earlier secrets count for another 24 hours**, so the other side can
  change over. After a leak, pass `keepPreviousHours: 0`.
- **`updateReceivedEvent` handles something once more** and waits for how it goes. When the app's code fails again, it
  answers with the `error`.
- `removeSubject({ subjectType, subjectId, exceptEventId? })`, `removeOrganization({ orgId, exceptEventId? })`,
  `removeUser({ userId })` and `receive({ source, id, type, payload })` are for server code only. `receive` takes in
  [an event that never came](docs/receiving.md#events-that-never-came).
- Server code that passes neither an actor nor a request is [trusted](../../core/better-apps/README.md#trusted-calls).
  It says whose destinations it means with `orgId`, or with `allOrgs: true` for one that hears from every organization.
  Browsers can send neither.
- Errors are `WebhooksError`s: `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `INVALID_INPUT`, `CONFLICT` and
  `LIMIT_EXCEEDED`. A sender can also get `MISSING_HEADERS`, `WRONG_SIGNATURE`, `TOO_OLD`, `INVALID_BODY`,
  `PAYLOAD_TOO_LARGE`, `NO_SECRET` and `RATE_LIMITED`.

## Checking a webhook

A receiver that gets a standard `Request` checks it with `verifyWebhook`, which runs anywhere with Web Crypto:

```ts
import type { WebhookEventOf } from "@better-apps/webhooks"
import { verifyWebhook } from "@better-apps/webhooks/verify"
import type { app } from "./app"

const event = await verifyWebhook<WebhookEventOf<typeof app>>(request, env.WEBHOOK_SECRET)
if (event.type === "booking.confirmed" && !event.isTest) {
  await addOrder(event.data.booking)
}
```

It throws a `WebhookVerificationError` for a request that can't be trusted. `WebhookEventOf` gives a receiver in the
app's own code base the types of its events. [What a receiver does](docs/receivers.md) is for everyone else, with an
example in Express.

## Events

Webhooks tells the app what happened, so the app can write to whoever added a destination or connected a system, or to
its own team:

| Event                                                               | When                                             |
| ------------------------------------------------------------------- | ------------------------------------------------ |
| `destination.created`, `destination.updated`, `destination.removed` | Someone added, changed or removed one            |
| `destination.failing`                                               | It has accepted nothing for an hour              |
| `destination.paused`                                                | Webhooks paused it, after 3 days                 |
| `destination.disabled`                                              | It answered `410 Gone`                           |
| `secret.rotated`, `secret.removed`                                  | Someone made a new secret, or removed an old one |
| `delivery.failed`                                                   | One event ran out of tries                       |
| `connection.created`, `connection.updated`, `connection.removed`    | Someone connected, changed or removed a system   |
| `connection.limited`                                                | It sent more in an hour than it may              |
| `receivedEvent.failed`                                              | The app's code couldn't handle what came in      |

`receivedEvent.failed` has the `receivedEvent`, without what was sent. Those about a connection have the `connection`,
and the others the `destination`. None has a secret. An address can hold a secret of its own, as Zapier's do, so keep it
out of your logs. Webhooks never sends these to a destination. An event about a try made right after a change reaches
the app's handlers with the next `deliverEvents()`.

## Tables

- `btap_webhooks_destination` has one row for each address or queue, with its status, and `btap_webhooks_subscription`
  the events it chose.
- `btap_webhooks_connection` has one row for each system that an organization connected.
- `btap_webhooks_secret` has the secrets, encrypted and each tied to its destination or connection.
- `btap_webhooks_event` has each event once, as it's sent, `btap_webhooks_event_subject` the records it's about,
  `btap_webhooks_delivery` one row for each destination that gets it, and `btap_webhooks_attempt` one for each try.
- `btap_webhooks_received_event` has each event that came in, with what was sent and how handling it went.

An event is deleted with its deliveries and attempts after `retentionDays`, and so is what came in.
[Tables](docs/tables.md) has the diagram and what each index is for.

## Query repository

Use `createWebhooksRepository<typeof app>().endpoints` from `@better-apps/webhooks/query` in loaders and
`createWebhooksRepository<typeof app>()` from `@better-apps/webhooks/react` for typed hooks. Both use the
[same client cache](../../core/query/README.md).
