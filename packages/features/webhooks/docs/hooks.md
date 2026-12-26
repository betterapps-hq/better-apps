# Webhooks hooks

React hooks with no UI, for the page where an organization manages its destinations.

## Setting them up

The app's client has to know the paths of the [API](api.md), as with every feature that has one. TypeScript asks for
them when they're missing:

```tsx
import { BetterAppsProvider } from "@better-apps/react"
// src/client.tsx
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
import { createWebhookHooks } from "@better-apps/webhooks/react"
import type { app } from "./server/app"

export const {
  useWebhookDestinations,
  useWebhookDestination,
  useWebhookDeliveries,
  useWebhookDelivery,
  useWebhookEventTypes
} = createWebhookHooks<typeof app>()
```

`import type` means nothing from the server reaches the page.

## The hooks

| Hook                                                                       | Reads                                                               | Does                                                           |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------- | -------------------------------------------------------------- |
| `useWebhookDestinations({ status?, direction? })`                          | `destinations`, a page at a time, and `canManage`                   | `create`, `update`, `remove`                                   |
| `useWebhookDestination(destinationId)`                                     | `destination` and its `secrets`                                     | `update`, `remove`, `rotateSecret`, `removeSecret`, `sendTest` |
| `useWebhookDeliveries({ destinationId, status?, from?, to?, direction? })` | `deliveries`, a page at a time                                      | `resend`                                                       |
| `useWebhookDelivery(deliveryId)`                                           | `delivery` with its `payload`, and its `attempts`, a page at a time | `resend`                                                       |
| `useWebhookEventTypes()`                                                   | `eventTypes`                                                        |                                                                |

- **Reading** gives `state` (`idle`, `loading`, `ready` or `error`), `error`, `refresh` and `isRefreshing`. Lists add
  `hasMore` and `loadMore`. Passing `null` waits, such as until someone picks a destination.
- **`canManage` says whether to show the page at all.** It's `null` until it's known. For someone who can't manage
  destinations it's `false`, with an empty list and no error.
- **Doing** takes what [its call](api.md#what-each-call-takes) takes, without the ids the hook was given. In a list, the
  first argument is the one it's about, such as `update(destination, { status: "paused" })`.
- **Each returns what changed, or `null` when it was refused**, with the reason in `writeError`. `remove` and
  `removeSecret` return `true` or `false`. `sendTest` and `resend` return the `delivery` and the `attempt`.
- **`isPending()` is true from the click until the answer**, and `isPending(id)` says it for one in a list. A test or
  "Send again" waits for the receiver, so that can take 15 seconds.
- **A new secret is only in what `create` and `rotateSecret` return.** The hooks don't keep it, so it's gone when the
  page that shows it is closed.
- **What was changed is loaded again everywhere.** After `sendTest`, the log on the same page has the test in it.
- **Nothing loads by itself.** A page that wants to see deliveries arrive calls `refresh`, such as every 10 seconds.

## Examples

`EventPicker` and `Time` in these are the app's own components.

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
          Nothing accepted since <Time value={destination.failingSince} />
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

## Where the types come from

Nobody writes down a list of events. The app's type has its features, and each of those has its events:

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

- **`queue` takes what the app's own kinds of queue ask for**, in the hooks and in server code.
- **A delivery's `payload` is one of the app's events, or `webhook.test`.** After `payload.type === "comment.created"`,
  `payload.data.comment` is known.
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
- A status that doesn't exist, such as `sent`.
- A client without the paths of webhooks.
- `webhooks()` without an `encryptionKey`.
- An event whose `getOrgId` can return `undefined`.
- An app's own event without a `getOrgId`, when a receiver expects it.

## What was tested

The examples on this page, the ones on the [other pages](spec.md) and these mistakes were compiled against the real
comments and domains features and an app's own `invoices`, with the prototype's types. The hooks themselves weren't run:
they're types until they're built.
