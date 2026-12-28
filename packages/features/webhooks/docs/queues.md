# Queues

A customer can have events put in a queue of their own instead of sent to an address. That helps when many events come
at once, or when their system has no public address. This page has what they fill in, what their token can do, how
webhooks sends to a queue, and what a new kind of queue needs.

What comes _in_ can go to a queue too: to the app's own or to a customer's. [Receiving](receiving.md#to-a-queue) has
that.

Only Cloudflare Queues for now. [Amazon SQS and Azure Service Bus](#amazon-sqs-and-azure-service-bus) come later, in the
same place.

## Turning it on

The app says which kinds its customers can choose. Without any, there are only addresses.

```ts
import { cloudflareQueues } from "@better-apps/queue-cloudflare"

webhooks({ encryptionKey: env.WEBHOOKS_KEY, queues: [cloudflareQueues()] })
```

The app needs no Cloudflare account for this, and doesn't have to run there.

## What a customer does

An admin at Globex wants bookings in a Cloudflare queue:

1. At Cloudflare they make a queue, such as `bookings`, and copy its queue ID and their account ID.
2. They make an API token with one permission, "Queues Edit", for that account only.
3. In the app's settings they add a destination, choose "A Cloudflare queue", fill in the three, and pick the events.
4. They press "Send a test", and see the message in their queue.
5. A Worker of theirs reads it:

```ts
export default {
  async queue(batch: MessageBatch<{ id: string; type: string; isTest: boolean; data: unknown }>) {
    for (const message of batch.messages) {
      if (message.body.type === "booking.confirmed" && !message.body.isTest) {
        await addOrder(message.body)
      }
      message.ack()
    }
  }
}
```

In code, step 3 is:

```ts
const made = await client.webhooks.create({
  queue: { type: "cloudflareQueues", accountId, queueId, apiToken },
  events: ["booking.confirmed", "booking.cancelled"]
})
```

- **The message is the same JSON** that [an address gets](spec.md#whats-sent), without a signature.
- **It can arrive more than once**, so their Worker keeps the ids it has handled. Order isn't promised either.
- **The queue has to be emptied in time.** Cloudflare keeps a message up to 14 days, and 24 hours on its free plan.

## What the token can do

Cloudflare has no token for one queue. This one can read, change and delete **every** queue in the customer's account.
So the app's settings page tells them before they paste it:

> This token can read, change and delete every queue in your Cloudflare account. Make one just for this, and give it
> only the Queues Edit permission. We store it encrypted, and never show it again.

And it offers the way without a token first, for whoever would rather not give one.

- **It's stored encrypted**, like [the secrets](spec.md#secrets), and tied to its destination.
- **It's never shown again.** Every answer has only `{ type, accountId, queueId }`. It isn't in the log, an event or an
  error, and what Cloudflare answers doesn't have it either.
- **Replacing it** takes three steps: make a new one at Cloudflare, enter it in the app, delete the old one at
  Cloudflare. In the app that's a `PATCH` of the whole `queue`.
- **When it stops working**, such as after somebody deleted it, Cloudflare answers 401 or 403. Events wait and are tried
  again like any other, the log shows the answer, and after an hour the app gets
  [`destination.failing`](spec.md#telling-the-owner).

## Without a token

A small Worker of the customer's own can take webhooks at an address and put them in the queue. The app then has an
ordinary address, and no access to their account:

```ts
import { Webhook } from "standardwebhooks"

export default {
  async fetch(request: Request, env: { BOOKINGS: Queue; WEBHOOK_SECRET: string }) {
    const body = await request.text()
    try {
      new Webhook(env.WEBHOOK_SECRET).verify(body, Object.fromEntries(request.headers))
    } catch {
      return new Response(null, { status: 400 })
    }
    await env.BOOKINGS.send(JSON.parse(body))
    return new Response(null, { status: 204 })
  }
}
```

It works for any other queue too, such as one at Amazon.

## How webhooks sends to a queue

- **One call a second for each destination, with up to 100 events.** Cloudflare lets a customer make 1,200 calls in 5
  minutes, for everything they do there, and blocks all of them for 5 minutes after that. One call for each event would
  use that up at 4 events a second. A test, or an event that somebody sends again, doesn't wait for that second.
- **So an event is in the queue about a second after it happened.** A first try waits that second, and takes along what
  happens in it.
- **"Too many" doesn't use up a try.** When Cloudflare answers 429, the whole destination waits for as long as it says,
  new events too, and then goes on. That's never less than the second between two calls. It isn't an event's fault, and
  the log shows it as an attempt.
- **Everything else is as for an address**: the 8 tries, the pause after 3 days, and the log. A call with 100 events
  gives each of them an attempt with the same answer.
- **An event that's too big is `failed` right away**, with `TOO_LARGE`, and the app gets `delivery.failed`. For
  Cloudflare that's over 128 KB. It doesn't say anything about the queue, so it doesn't count as refused.
  - An event about hundreds of people can be that big, such as `event.cancelled` for a full hall. An app that has those
    leaves out what its customers don't need in [`transform`](options.md#transform).
- **When an app stops offering a kind of queue**, its destinations stay, their events wait, and `onError` hears of it.

## The app's own queue

An app that wants events in a queue of its own doesn't need a destination. It listens, and writes to its own binding:

```ts
export const app = createBetterApps({
  database,
  identity,
  features: [scheduling()],
  on: {
    scheduling: {
      "booking.confirmed": async (event) => env.WAREHOUSE.send(event)
    }
  }
})
```

Core tries that again when it fails, as with every handler.

## What a new kind of queue needs

A package fills in one type, which `@better-apps/webhooks` exports. Webhooks does everything else: when to send, how
many at once, encrypting, retries and the log.

```ts
import type { SendResult } from "@better-apps/webhooks"

/** One kind of queue that customers can choose. */
export type QueueAdapter<
  Input extends { type: string } = { type: string },
  Settings extends Record<string, string> = Record<string, string>
> = {
  /** What a customer's `queue` has as its `type`, such as `cloudflareQueues`. */
  type: Input["type"]
  /** How much it takes. */
  limits: { messageBytes: number; batchMessages: number; batchBytes: number; callsPerSecond: number }
  /**
   * Checks what the customer filled in, and splits it. `settings` is stored as it is and shown. `credentials` is stored
   * encrypted and never shown, or null when there are none. It throws a `BetterAppsError` with `INVALID_INPUT` when
   * something is wrong.
   */
  parse(input: Input): { settings: Settings; credentials: string | null }
  /** Puts messages in the queue, and returns what came back for each, in the same order. */
  send(
    messages: readonly { id: string; body: string }[],
    to: {
      settings: Settings
      credentials: string | null
      orgId: string | null
      destinationId: string
      /**
       * Makes a `POST` with the same checks as for an address: it goes to no private address, follows no redirect, and
       * reads the first 1 KB of the answer.
       */
      fetch: typeof fetch
      /** Ends when the time for the whole call is up. */
      signal: AbortSignal
    }
  ): Promise<readonly SendResult[]>
}
```

- **`parse` accepts no address.** Cloudflare's two ids are 32 characters from `0` to `9` and `a` to `f`, and the host is
  always `api.cloudflare.com`. So nobody can point a queue at something else.
- **`Settings` is what a page can show of a queue**, such as `{ accountId: string; queueId: string }`. The hooks have it
  as the type of a destination's `queue`.
- **`credentials` can be `null`**, for a cloud that gives access without a key.
- **It's in `@better-apps/webhooks` and not in core**, as attachments has the type for storage and domains the one for
  hostnames. Core needs nothing for it.

## Amazon SQS and Azure Service Bus

These come later. Each is a package of its own that fills in the same type:

- **Amazon SQS.** The customer makes a role that may only write to one queue and that the app's AWS account can use,
  with an external ID that's the same for all of that organization's queues. That's what AWS advises for a service with
  many customers, and it needs no key. The app refuses a role that also works without the external ID, since another
  customer could then write to that queue.
- **Azure Service Bus.** The customer gives a connection string that can only send to one queue. It's stored encrypted,
  like Cloudflare's token.

## What was tested

The prototype sent to a made-up queue with Cloudflare's limits, and a clock that runs faster:

| What happens                                       | Calls            | An event was in the queue after           |
| -------------------------------------------------- | ---------------- | ----------------------------------------- |
| An event now and then                              | One each         | 1.2 seconds                               |
| 50 a second for 2 minutes                          | 120              | 0.7 seconds, and 1.2 at most              |
| 2,000 in one second                                | 20               | 65 seconds, and 74 at most                |
| The customer had used up their calls for 5 minutes | 4, and 2 refused | 3.6 minutes, and 6 at most. None was lost |

The feature's own tests use a made-up queue too, and those of
[`@better-apps/queue-cloudflare`](../../../adapters/queue-cloudflare/README.md) imitate Cloudflare's API.

On 2026-12-28 the example app, on a computer, sent a test and an `invoice.paid` to a real Cloudflare queue, one after
the other. Both were in the queue as JSON. Many events at once, and what happens when a real queue is deleted, are still
to be tried.
