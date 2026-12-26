# Webhooks hooks

React hooks with no UI, for the page where an organization manages its endpoints. An app makes them once, from its own
app's type:

```ts
// src/webhook-hooks.ts
import { createWebhookHooks } from "@better-apps/webhooks/react"
import type { app } from "./server/app"

export const {
  useWebhookEndpoints,
  useWebhookEndpoint,
  useWebhookDeliveries,
  useWebhookDelivery,
  useWebhookEventTypes
} = createWebhookHooks<typeof app>()
```

`import type` means nothing from the server reaches the page.

## The hooks

| Hook                                                                    | Reads                                                               | Does                                                         |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------ |
| `useWebhookEndpoints({ status?, direction? })`                          | `endpoints`, a page at a time                                       | `create`, `update`, `remove`                                 |
| `useWebhookEndpoint(endpointId)`                                        | `endpoint` and its `secrets`                                        | `update`, `remove`, `rollSecret`, `removeSecret`, `sendTest` |
| `useWebhookDeliveries({ endpointId, status?, from?, to?, direction? })` | `deliveries`, a page at a time                                      | `resend`                                                     |
| `useWebhookDelivery(deliveryId)`                                        | `delivery` with its `payload`, and its `attempts`, a page at a time | `resend`                                                     |
| `useWebhookEventTypes()`                                                | `eventTypes`                                                        |                                                              |

- **Reading** gives `state` (`idle`, `loading`, `ready` or `error`), `error`, `refresh` and `isRefreshing`. Lists add
  `hasMore` and `loadMore`. Passing `null` waits, such as until someone picks an endpoint.
- **Doing** takes what [its call](api.md#what-each-call-takes) takes, without the ids the hook was given. In a list, the
  first argument is the one it's about, such as `update(endpoint, { status: "paused" })`. Each returns what changed, or
  `null` when it was refused, with the reason in `writeError`. `remove` and `removeSecret` return `true` or `false`.
- **`isPending()` is true from the click until the answer**, and `isPending(id)` says it for one in a list. A test or
  "Send again" waits for the receiver, so that can take 15 seconds.
- **A new secret is only in what `create` and `rollSecret` return.** The hooks don't keep it, so it's gone when the page
  that shows it is closed.
- **What was changed is loaded again everywhere.** After `sendTest`, the log on the same page has the test in it.
- **Someone who can't manage endpoints gets `error.code` `FORBIDDEN`** from `useWebhookEndpoints`. A page can leave out
  its menu item then.
- **Nothing loads by itself.** A page that wants to see deliveries arrive calls `refresh`, such as every 10 seconds.

## Examples

### Adding an endpoint

```tsx
import { useState } from "react"
import { useWebhookEndpoints, useWebhookEventTypes } from "./webhook-hooks"

export function AddEndpoint() {
  const { create, isPending, writeError } = useWebhookEndpoints()
  const { eventTypes } = useWebhookEventTypes()
  const [url, setUrl] = useState("")
  const [events, setEvents] = useState<typeof eventTypes>([])
  const [secret, setSecret] = useState<string | null>(null)

  async function add() {
    const made = await create({ url, events: events.map(({ type }) => type) })
    setSecret(made?.secret ?? null)
  }

  if (secret) {
    return <p>Copy this secret now. You can't see it again: {secret}</p>
  }
  return (
    <form action={add}>
      <input aria-label="Address" type="url" value={url} onChange={(event) => setUrl(event.target.value)} />
      <EventPicker options={eventTypes} value={events} onChange={setEvents} />
      {writeError && <p role="alert">{writeError.message}</p>}
      <button disabled={isPending()}>Add endpoint</button>
    </form>
  )
}
```

`EventPicker` is the app's own.

### One endpoint, with a test

```tsx
import { useWebhookEndpoint } from "./webhook-hooks"

export function Endpoint({ endpointId }: { endpointId: string }) {
  const { endpoint, update, sendTest, isPending } = useWebhookEndpoint(endpointId)
  if (!endpoint) return null

  async function test() {
    const sent = await sendTest()
    if (sent) {
      const { statusCode, durationMs, error } = sent.attempt
      alert(statusCode ? `${statusCode}, in ${durationMs} ms` : `No answer: ${error}`)
    }
  }

  return (
    <section>
      <h2>{endpoint.url}</h2>
      {endpoint.status === "paused" && (
        <p>
          Paused. Events wait until you turn it on.
          <button onClick={() => update({ status: "enabled" })}>Turn on</button>
        </p>
      )}
      {endpoint.status === "enabled" && endpoint.failingSince && <p>Not answering since {endpoint.failingSince}</p>}
      <button disabled={isPending()} onClick={test}>
        Send a test
      </button>
    </section>
  )
}
```

### The log

```tsx
import { useWebhookDeliveries } from "./webhook-hooks"

export function FailedDeliveries({ endpointId }: { endpointId: string }) {
  const { deliveries, resend, isPending, hasMore, loadMore } = useWebhookDeliveries({ endpointId, status: ["failed"] })
  return (
    <>
      <ul>
        {deliveries.map((delivery) => (
          <li key={delivery.id}>
            {delivery.event.type}, {delivery.event.timestamp}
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

- **`events` in `create` and `update` only takes names that exist**, and an editor completes them.
- **A delivery's `payload` is one of the app's events**, so after `payload.type === "comment.created"`,
  `payload.data.comment` is known.
- **Dates are text in all of these**, since that's how they arrive.
- **An app with a `transform` sends something else than its features' data**, so its receivers get the type from what
  `transform` returns, and not from `WebhookEventOf`.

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

- An event that doesn't exist, such as `comment.create`, in `create`, `update` and the hooks.
- An event that stays inside the app, such as a feature's timer.
- An event of webhooks itself, such as `endpoint.paused`, in a receiver.
- An endpoint without `events`.
- An endpoint with both a `url` and a `queue`.
- A `queue` from the browser.
- A status that doesn't exist, such as `sent`.
- `webhooks()` without an `encryptionKey`.
- An event whose `getOrgId` can return `undefined`.
- An app's own event without a `getOrgId`, when a receiver expects it.

## What was tested

The examples on this page, the ones in the [spec](spec.md) and these mistakes were compiled against the real comments
and domains features and an app's own `invoices`, with the prototype's types. The hooks themselves weren't run: they're
types until they're built.
