# @better-apps/webhooks

Sends an app's events to other systems. Each organization adds the addresses that should hear from the app and chooses
the events for each, such as `booking.confirmed`. Webhooks signs every request as
[Standard Webhooks](https://www.standardwebhooks.com) describes, tries again when a receiver doesn't answer, and pauses
one that stays down.

The [spec](docs/spec.md) has every rule, and what's planned.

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
  and `removeUser({ userId })` when a person is.

An admin of an organization then adds a destination, and gets the secret that its requests are signed with:

```ts
const { destination, secret } = await client.webhooks.create({
  url: "https://orders.acme.com/hooks",
  events: ["booking.confirmed", "booking.cancelled"]
})
// Shown once. Nobody can read it again.
showSecret(secret.value)
```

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

- **`resend` sends one delivery once more**, whatever its status, and waits for the answer. It uses up none of its
  tries.
- **`sendTest` sends a made-up event once**, with `isTest: true` in it. It's an example of the `type` you pass, or an
  empty `webhook.test`.
- **Both work while a destination is paused or disabled**, so someone can check their receiver first. It stays paused or
  disabled.
- **A receiver that refuses isn't an error.** `attempt.status` says how it went, and nothing else changes. When it
  accepts, one that was down gets everything that waits.
- **Limit how often someone can call these two**, as with other calls that make requests.

## In the browser

`@better-apps/webhooks/react` has hooks with no UI. Make them once, from the app's type:

```ts
import { createWebhookHooks } from "@better-apps/webhooks/react"
import type { app } from "./server/app"

export const { useWebhookDestinations, useWebhookDestination, useWebhookDeliveries } = createWebhookHooks<typeof app>()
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

[Hooks](docs/hooks.md) has all of them, with examples. `@better-apps/webhooks/client` has the same without React.

## Options

[Options](docs/options.md) explains each of these:

- `encryptionKey` encrypts the secrets in the database. With a list, the first encrypts and all of them can read, so a
  key can be replaced.
- `canManage` says who manages an organization's destinations: people with the role `owner` or `admin`, by default.
- `isOffered` says which events can be chosen, and `canReceive` whether a destination gets one that it chose.
- `metadata` is a schema for what the app keeps with a destination.
- `transform` makes what's sent as an event's `data`.
- `retryDelays`, `pauseAfterDays` and `timeoutSeconds` are about receivers that don't answer.
- `retentionDays` is how long an event is kept, 30 days by default.
- `maxPerOrg` is the most destinations of an organization, 10 by default.
- `maxConcurrentSends` is the most requests at the same time, 6 on Workers and 50 elsewhere.
- `allowLocalAddresses` lets destinations be on your own computer. Use it for development only.
- `send` makes the requests instead of webhooks, such as through a proxy.

## Actions

Each answers at an address under `/api/apps/webhooks`:

| Method and path                                         | Call                                                                    |
| ------------------------------------------------------- | ----------------------------------------------------------------------- |
| `GET /event-types`                                      | `listEventTypes()`                                                      |
| `GET /event-types/:type`                                | `getEventType({ type })`, with an example                               |
| `GET /destinations`                                     | `list({ status, metadata })`, a page at a time                          |
| `POST /destinations`                                    | `create({ url, events, description, metadata })`                        |
| `GET /destinations/:destinationId`                      | `get({ destinationId })`                                                |
| `PATCH /destinations/:destinationId`                    | `update({ destinationId, status })` and the rest                        |
| `DELETE /destinations/:destinationId`                   | `remove({ destinationId })`                                             |
| `GET /destinations/:destinationId/secrets`              | `listSecrets({ destinationId })`                                        |
| `POST /destinations/:destinationId/secrets`             | `rotateSecret({ destinationId })`                                       |
| `GET /destinations/:destinationId/secrets/:secretId`    | `getSecret({ destinationId, secretId })`                                |
| `DELETE /destinations/:destinationId/secrets/:secretId` | `removeSecret({ destinationId, secretId })`                             |
| `GET /destinations/:destinationId/deliveries`           | `listDeliveries({ destinationId, status, from, to })`, a page at a time |
| `POST /destinations/:destinationId/deliveries`          | `sendTest({ destinationId, type })`                                     |
| `GET /deliveries/:deliveryId`                           | `getDelivery({ deliveryId })`, with what's sent                         |
| `GET /deliveries/:deliveryId/attempts`                  | `listAttempts({ deliveryId })`, a page at a time                        |
| `POST /deliveries/:deliveryId/attempts`                 | `resend({ deliveryId })`                                                |
| `GET /deliveries/:deliveryId/attempts/:attemptId`       | `getAttempt({ deliveryId, attemptId })`                                 |

- **A destination that someone can't manage answers 404**, as if it weren't there, and so does everything in its log.
- **`update` with `status`** turns a destination on or off: `enabled`, `paused` or `disabled`. While it's paused, its
  events wait. While it's disabled, it gets none, and what waited becomes `failed`.
- **`rotateSecret` lets the earlier secrets count for another 24 hours**, so a receiver can change over. After a leak,
  pass `keepPreviousHours: 0`.
- `removeOrganization({ orgId })` and `removeUser({ userId })` are for server code only.
- Server code that passes neither an actor nor a request is [trusted](../../core/better-apps/README.md#trusted-calls).
  It says whose destinations it means with `orgId`, or with `allOrgs: true` for one that hears from every organization.
  Browsers can send neither.
- Errors are `WebhooksError`s: `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `INVALID_INPUT`, `CONFLICT` and
  `LIMIT_EXCEEDED`.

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

Webhooks tells the app what happened to a destination, so the app can write to whoever added it:

| Event                                                               | When                                             |
| ------------------------------------------------------------------- | ------------------------------------------------ |
| `destination.created`, `destination.updated`, `destination.removed` | Someone added, changed or removed one            |
| `destination.failing`                                               | It has accepted nothing for an hour              |
| `destination.paused`                                                | Webhooks paused it, after 3 days                 |
| `destination.disabled`                                              | It answered `410 Gone`                           |
| `secret.rotated`, `secret.removed`                                  | Someone made a new secret, or removed an old one |
| `delivery.failed`                                                   | One event ran out of tries                       |

Each has the `destination`, and none has a secret. An address can hold a secret of its own, as Zapier's do, so keep it
out of your logs. Webhooks never sends these to a destination. An event about a try made right after a change reaches
the app's handlers with the next `deliverEvents()`.

## Tables

- `webhookDestination` has one row for each address, with its status, and `webhookSubscription` the events it chose.
- `webhookSecret` has the secrets, encrypted and each tied to its destination.
- `webhookEvent` has each event once, as it's sent, `webhookDelivery` one row for each destination that gets it, and
  `webhookAttempt` one for each try.

An event is deleted with its deliveries and attempts after `retentionDays`. [Tables](docs/tables.md) has the diagram and
what each index is for.
