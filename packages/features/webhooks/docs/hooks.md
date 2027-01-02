# Webhooks hooks

React hooks with no UI, for the pages where an organization manages its destinations and its connections, and where the
app's own people see what came in.

## Setting them up

The app's client has to know the paths of the [API](api.md), as with every feature that has one. TypeScript asks for
them when they're missing:

```tsx
// src/client.tsx

import { BetterAppsProvider } from "@better-apps/react"
import { webhooksHttp } from "@better-apps/webhooks/http"
import { createBetterAppsClient } from "better-apps/client"
import type { ReactNode } from "react"
import type { app } from "./server/app"

const client = createBetterAppsClient<typeof app>({ http: { webhooks: webhooksHttp } })

export function Providers({ children }: { children: ReactNode }) {
  return <BetterAppsProvider client={client}>{children}</BetterAppsProvider>
}
```

The hooks are made once, from the app's own type:

```ts
// src/webhook-hooks.ts
import { createWebhooksRepository } from "@better-apps/webhooks/react"
import type { app } from "./server/app"

export const {
  useWebhookDestinations,
  useWebhookDestination,
  useWebhookDeliveries,
  useWebhookDelivery,
  useWebhookEventTypes,
  useWebhookEventType,
  useWebhookQueueTypes,
  useWebhookSources,
  useWebhookConnections,
  useWebhookConnection,
  useReceivedEvents,
  useReceivedEvent
} = createWebhooksRepository<typeof app>().views
```

`import type` means nothing from the server reaches the page.

## The hooks

| Hook                                                                                                        | Reads                                                               | Does                                                           |
| ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- | -------------------------------------------------------------- |
| `useWebhookDestinations({ status?, metadata?, direction? })`                                                | `destinations`, a page at a time, and `canManage`                   | `create`, `update`, `remove`                                   |
| `useWebhookDestination(destinationId)`                                                                      | `destination` and its `secrets`                                     | `update`, `remove`, `rotateSecret`, `removeSecret`, `sendTest` |
| `useWebhookDeliveries({ destinationId and/or subjectType and subjectId, status?, from?, to?, direction? })` | `deliveries`, a page at a time                                      | `resend`                                                       |
| `useWebhookDelivery(deliveryId)`                                                                            | `delivery` with its `payload`, and its `attempts`, a page at a time | `resend`                                                       |
| `useWebhookEventTypes()`                                                                                    | `eventTypes`                                                        |                                                                |
| `useWebhookEventType(type)`                                                                                 | `eventType` with its `example`                                      |                                                                |
| `useWebhookQueueTypes()`                                                                                    | `queueTypes`                                                        |                                                                |
| `useWebhookSources()`                                                                                       | `sources`                                                           |                                                                |
| `useWebhookConnections({ direction? })`                                                                     | `connections`, a page at a time, and `canManage`                    | `create`, `update`, `remove`                                   |
| `useWebhookConnection(connectionId)`                                                                        | `connection` and its `secrets`                                      | `update`, `remove`, `addSecret`, `removeSecret`                |
| `useReceivedEvents({ source or connectionId, status?, from?, to?, direction? })`                            | `receivedEvents`, a page at a time                                  | `handleAgain`                                                  |
| `useReceivedEvent(receivedEventId)`                                                                         | `receivedEvent` with its `payload`                                  | `handleAgain`                                                  |

- **Reading** gives `state` (`idle`, `loading`, `ready` or `error`), `error`, `refresh` and `isRefreshing`. Lists add
  `hasMore` and `loadMore`. Passing `null` waits, such as until someone picks a destination.
- **Losing management access clears cached destinations and connections**, including other filters and page sizes.
  Source logs have a separate permission. A refusal for either permission clears the cached source catalog and incoming
  payloads, since either can grant access. An expired session clears all webhook reads. A missing destination clears its
  own details and logs without affecting other destinations. When a list reports a permission denial, individual records
  still report `NOT_FOUND` so their existence stays private.
- **`loadMore()` waits for a refresh** and uses the updated cursor. Overlapping calls share the next page. A failed
  refresh or a client reset cancels the waiting request.
- **Every list takes a `limit`**, which is how many rows a page has. It's 20 unless you say otherwise, and at most 100.
  `useWebhookDeliveries({ destinationId, status: ["delivered"], limit: 1 })` loads only the newest one that arrived.
- **`useWebhookDeliveries` takes a destination, a record, or both**: a destination's own log, what was sent about
  [one record](#what-was-sent-about-one-record) everywhere, or what one destination got about it.
- **`canManage` says whether to show the page at all.** It's `null` until it's known. For someone who can't manage
  destinations it's `false`, with an empty list and no error.
- **Doing** takes what [its call](api.md#what-each-call-takes) takes, without the ids the hook was given. In a list, the
  first argument is the one it's about, such as `update(destination, { status: "paused" })`.
- **Each returns what changed, or `null` when it was refused**, with the reason in `writeError`. `remove` and
  `removeSecret` return `true` or `false`. `sendTest` and `resend` return the `delivery` and the `attempt`. Only the
  most recently started change can set `writeError`.
- **`sendTest({ type })`** sends the example of that event, and `sendTest()` an empty one.
- **`isPending()` is true from the click until the answer**, and `isPending(id)` says it for one in a list. A test or
  "Send again" waits for the receiver, so that can take 15 seconds.
- **A new secret is only in what `create`, `rotateSecret` and `addSecret` return.** The hooks don't keep it, so it's
  gone when the page that shows it is closed.
- **What was changed is loaded again everywhere.** After `sendTest`, the log on the same page has the test in it. What
  was removed isn't asked for again: a hook that still has its id gives the error `NOT_FOUND`.
- **Nothing loads by itself.** A page that wants to see deliveries arrive calls `refresh`, such as every 10 seconds.

## Examples

`EventPicker`, `Time` and `Copy` in these are the app's own components.

### Adding an address

```tsx
import { useState } from "react"
import { useWebhookDestinations, useWebhookEventTypes } from "./webhook-hooks"

export function AddDestination() {
  const { create, isPending, writeError } = useWebhookDestinations()
  const { eventTypes } = useWebhookEventTypes()
  const [url, setUrl] = useState("")
  const [events, setEvents] = useState<typeof eventTypes>([])
  const [secret, setSecret] = useState<string | null>(null)

  async function add() {
    const made = await create({ url, events: events.map(({ type }) => type) })
    setSecret(made?.secret?.value ?? null)
  }

  if (secret) {
    return <p>Copy this secret now. You can't see it again: {secret}</p>
  }
  return (
    <form action={add}>
      <input aria-label="Address" type="url" value={url} onChange={(event) => setUrl(event.target.value)} />
      <EventPicker options={eventTypes} value={events} onChange={setEvents} />
      {writeError && <p role="alert">{writeError.message}</p>}
      <button disabled={isPending()}>Add destination</button>
    </form>
  )
}
```

For a [queue](queues.md), `create` takes a `queue` instead of a `url`. There's no secret to show then:

```ts
await create({ queue: { type: "cloudflareQueues", accountId, queueId, apiToken }, events: ["booking.confirmed"] })
```

### The webhooks of one form

In an app that keeps [a form with each destination](spec.md#a-webhook-for-one-form):

```tsx
import { useWebhookDestinations } from "./webhook-hooks"

export function FormWebhooks({ formId }: { formId: string }) {
  const { destinations, create, isPending, writeError } = useWebhookDestinations({ metadata: { formId } })

  async function add(form: FormData) {
    await create({ url: String(form.get("url")), events: ["response.created"], metadata: { formId } })
  }

  return (
    <form action={add}>
      <ul>
        {destinations.map((destination) => (
          <li key={destination.id}>{destination.url}</li>
        ))}
      </ul>
      <input aria-label="Address" name="url" type="url" required />
      {writeError && <p role="alert">{writeError.message}</p>}
      <button disabled={isPending()}>Add webhook</button>
    </form>
  )
}
```

A real page also shows the secret that `create` returns, as in the first example.

### One destination, with a test

```tsx
import { useWebhookDestination } from "./webhook-hooks"

export function Destination({ destinationId }: { destinationId: string }) {
  const { destination, update, sendTest, isPending, writeError } = useWebhookDestination(destinationId)
  if (!destination) return null

  async function test() {
    const sent = await sendTest()
    if (sent) {
      const { statusCode, durationMs, error } = sent.attempt
      alert(statusCode ? `${statusCode}, in ${durationMs} ms` : `No answer: ${error}`)
    }
  }

  return (
    <section>
      <h2>{destination.url ?? destination.description ?? "Queue"}</h2>
      {destination.status === "paused" && (
        <p>
          {destination.statusReason === "failing" ? "Paused, because it accepted nothing for 3 days. " : "Paused. "}
          Events wait until you turn it on.
          <button disabled={isPending()} onClick={() => update({ status: "enabled" })}>
            Turn on
          </button>
        </p>
      )}
      {destination.status === "enabled" && destination.failingSince && (
        <p>
          Nothing accepted since <Time value={destination.failingSince} />, and {destination.pendingCount} wait.
          {destination.nextAttemptTime && (
            <>
              {" "}
              Next try: <Time value={destination.nextAttemptTime} />
            </>
          )}
        </p>
      )}
      <button disabled={isPending()} onClick={test}>
        Send a test
      </button>
      {writeError && <p role="alert">{writeError.message}</p>}
    </section>
  )
}
```

### The log

```tsx
import { useWebhookDeliveries } from "./webhook-hooks"

export function FailedDeliveries({ destinationId }: { destinationId: string }) {
  const { deliveries, resend, isPending, hasMore, loadMore } = useWebhookDeliveries({
    destinationId,
    status: ["failed"]
  })
  return (
    <>
      <ul>
        {deliveries.map((delivery) => (
          <li key={delivery.id}>
            {delivery.event.type} <Time value={delivery.event.timestamp} />
            {delivery.lastAttempt && <span>{delivery.lastAttempt.statusCode ?? delivery.lastAttempt.error}</span>}
            <button disabled={isPending(delivery.id)} onClick={() => resend(delivery)}>
              Send again
            </button>
          </li>
        ))}
      </ul>
      {hasMore && <button onClick={loadMore}>Show more</button>}
    </>
  )
}
```

### What was sent about one record

On the page of one answer, for whoever manages the webhooks: did the job board get it?

```tsx
import { useWebhookDeliveries, useWebhookDestinations } from "./webhook-hooks"

export function SentTo({ responseId }: { responseId: string }) {
  const { destinations } = useWebhookDestinations()
  const { deliveries } = useWebhookDeliveries({ subjectType: "formResponse", subjectId: responseId })
  return (
    <ul>
      {deliveries.map((delivery) => {
        const destination = destinations.find(({ id }) => id === delivery.destinationId)
        return (
          <li key={delivery.id}>
            {destination?.description ?? destination?.url}: {delivery.event.type}, {delivery.status}
            {delivery.attemptCount > 1 && `, tried ${delivery.attemptCount} times`}
          </li>
        )
      })}
    </ul>
  )
}
```

In a destination's log, `delivery.event.subjects` has the ids of what each event is about. The app looks up what that's
called now, so the log keeps no names.

### Connecting a customer's own system

The address is there first, since the sender wants it before it shows a secret:

```tsx
import { useWebhookConnection, useWebhookConnections } from "./webhook-hooks"

export function ConnectShop({ onConnected }: { onConnected: (connectionId: string) => void }) {
  const { create, isPending, writeError } = useWebhookConnections()

  async function connect() {
    const made = await create({ source: "shops" })
    if (made) onConnected(made.connection.id)
  }

  return (
    <>
      <button disabled={isPending()} onClick={connect}>
        Connect a shop
      </button>
      {writeError && <p role="alert">{writeError.message}</p>}
    </>
  )
}

export function ShopConnection({ connectionId }: { connectionId: string }) {
  const { connection, addSecret, isPending, writeError } = useWebhookConnection(connectionId)
  if (!connection) return null
  const { lastReceivedAt, lastRefusedAt, lastRefusal } = connection
  // A refusal stays there after things work again.
  const isRefused = lastRefusedAt !== null && (lastReceivedAt === null || lastRefusedAt > lastReceivedAt)

  async function save(form: FormData) {
    await addSecret({ secret: String(form.get("secret")) })
  }

  return (
    <section>
      <p>In your shop, add a webhook for new orders with this address:</p>
      <Copy text={new URL(connection.path, window.location.origin).href} />
      <form action={save}>
        <label>
          The secret your shop shows
          <input name="secret" type="password" autoComplete="off" required />
        </label>
        {writeError && <p role="alert">{writeError.message}</p>}
        <button disabled={isPending()}>Save</button>
      </form>
      {isRefused && lastRefusal === "WRONG_SIGNATURE" && <p>The last one didn't match this secret.</p>}
      {isRefused && lastRefusal === "RATE_LIMITED" && <p>Your shop sent too much in an hour. It works again soon.</p>}
      {lastReceivedAt && (
        <p>
          Last received <Time value={lastReceivedAt} />
        </p>
      )}
    </section>
  )
}
```

Both times are up to a minute behind, except that what comes in after a refusal counts right away.

**A sender such as GitHub asks for a secret**, so webhooks makes one, and `create` returns it this one time. A page that
offers both kinds looks at `secretFrom`:

```tsx
import type { ConnectableSourceName } from "@better-apps/webhooks"
import { useState } from "react"
import type { app } from "./server/app"
import { useWebhookConnections, useWebhookSources } from "./webhook-hooks"

export function ConnectSystem() {
  const { sources } = useWebhookSources()
  const { create, isPending } = useWebhookConnections()
  const [made, setMade] = useState<{ path: string; secret: string | null }>()

  async function connect(source: ConnectableSourceName<typeof app>) {
    const result = await create({ source })
    if (result) setMade({ path: result.connection.path, secret: result.secret?.value ?? null })
  }

  return (
    <>
      {sources
        .filter((source) => source.hasConnections)
        .map((source) => (
          <button key={source.name} disabled={isPending()} onClick={() => connect(source.name)}>
            Connect {source.type}
            {source.secretFrom === "sender" && ", which shows you a secret"}
          </button>
        ))}
      {made && <Copy text={new URL(made.path, window.location.origin).href} />}
      {made?.secret && (
        <p>
          Enter this secret there too. You can only see it now: <Copy text={made.secret} />
        </p>
      )}
    </>
  )
}
```

### What came in

```tsx
import { useReceivedEvents } from "./webhook-hooks"

export function PaymentsToHandle() {
  const { receivedEvents, handleAgain, isPending } = useReceivedEvents({
    source: "stripe",
    status: ["pending", "failed"]
  })
  return (
    <ul>
      {receivedEvents.map((event) => (
        <li key={event.id}>
          {event.type} {event.error}
          <button disabled={isPending(event.id)} onClick={() => handleAgain(event)}>
            Handle again
          </button>
        </li>
      ))}
    </ul>
  )
}
```

One that didn't work is `pending` for 3 days, with its last `error`, and only then `failed`. So the list has both.

## Where the types come from

Nobody writes down a list of events. The app's type has those of its features, and its own:

```ts
import type { WebhookEventOf, WebhookEventType } from "@better-apps/webhooks"
import type { app } from "./server/app"

/** "booking.confirmed", "comment.created", "invoice.paid", "*" and so on. */
export type EventType = WebhookEventType<typeof app>
/** What a receiver gets, as one type for each event. */
export type AppEvent = WebhookEventOf<typeof app>
```

- **In the hooks, `events` only takes names that exist**, and an editor completes them.
- **In server code, `app.api.webhooks.create` takes any text**, since a feature can't see the features next to it. The
  call refuses a name that doesn't exist. `satisfies` makes the compiler check it too:

  ```ts
  const events = ["comment.created", "invoice.paid"] satisfies WebhookEventType<typeof app>[]
  ```

- **`queue` takes what the app's own kinds of queue ask for**, in the hooks and in server code. A destination's own
  `queue` has the settings of its kind: after `queue.type === "cloudflareQueues"`, `queue.accountId` is known. The token
  isn't in the type, since it's never shown.
- **Sources have the names from the app's code**, in the hooks and in server code. `create` takes those that customers
  can connect, which are the ones with `hasConnections`. `useReceivedEvents` takes all of them.
- **`metadata` has the type of [the app's schema](options.md#metadata)**: what it accepts in `create` and `update`, and
  what it returns in a `destination`, in the filter and in `canReceive`.
- **What a source hands on is in the list too**, such as `shops.orders.create`, from the `events` in its options. With a
  type of its own, as in `stripe<Stripe.Event>`, any name that starts with the source's is taken, since TypeScript then
  can't see which ones there are. The call still refuses one that isn't there.
- **In `handle`, `event.payload` is `unknown`** unless the source is given a type.
- **A delivery's `payload` is one of the app's events, or `webhook.test`.** After `payload.type === "comment.created"`,
  `payload.data.comment` is known.
- **A delivery's `event.type` is one of the same names**, and `useWebhookEventType` only takes those. Its `example` has
  the type of that event's `data`.
- **A name from a page's address is any text**, so look it up first:
  `eventTypes.find(({ type }) => type === text)?.type`.
- **Dates are text in all of these**, since that's how they arrive.
- **In an app with a [`transform`](options.md#transform), `data` has the type that returns.** When it passes on an
  event's own `data` for some events, that's `unknown`, and a receiver checks it.

A receiver in the app's own code base, such as a second Worker, uses the same type:

```ts
import type { WebhookEventOf } from "@better-apps/webhooks"
import { verifyWebhook } from "@better-apps/webhooks/verify"
import type { app } from "./server/app"

export async function receive(request: Request, secret: string) {
  const event = await verifyWebhook<WebhookEventOf<typeof app>>(request, secret)
  if (event.type === "comment.created") {
    console.log(event.data.comment.id)
  }
}
```

A receiver without the app's code gets `data` as `unknown`, and checks it with a schema of its own.

## Mistakes the compiler catches

- An event that doesn't exist, such as `comment.create`, in the hooks and with `satisfies`.
- Choosing an event that stays inside the app, such as a feature's timer, or `webhook.test`.
- An event of webhooks itself, such as `destination.paused`, in a receiver.
- A destination without `events`.
- A destination with both a `url` and a `queue`.
- A kind of queue that the app doesn't offer, or one without its token.
- Reading a queue's token from a destination.
- A status that doesn't exist, such as `sent`.
- A source that the app doesn't have, or connecting one that only the app itself uses.
- Comparing a delivery's `event.type` with a name that doesn't exist.
- A name in `metadata` that the app's schema doesn't have, such as `formID`, also in `canReceive`. There it would let
  everything through.
- `metadata` in an app without a schema for it.
- A client without the paths of webhooks.
- `webhooks()` without an `encryptionKey`.
- A source without a `secret`, with one that can be `undefined`, or with both a `secret` and `connections`.
- An `example` that doesn't fit its event.
- `useReceivedEvents` without a source or a connection.
- `useWebhookDeliveries` without a destination or a record, or with only half of a record.
- An event whose `getOrgId` can return `undefined`.
- An app's own event without a `getOrgId`, when a receiver expects it.

## What was tested

The examples on this page, the ones on the [other pages](spec.md) and these mistakes were compiled against the real
comments and domains features and an app's own `invoice.paid`, with the prototype's types. The hooks that are built have
tests of their own.
