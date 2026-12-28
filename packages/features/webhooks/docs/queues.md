# Queues

A customer can have events put in a queue of their own instead of sent to an address. That helps when many events come
at once, or when their system has no public address. This page has what they fill in, what they allow the app to do, how
webhooks sends to a queue, and what a new kind of queue needs.

What comes _in_ can go to a queue too: to the app's own or to a customer's. [Receiving](receiving.md#to-a-queue) has
that.

## Turning it on

The app says which kinds its customers can choose. Without any, there are only addresses.

```ts
import { cloudflareQueues } from "@better-apps/queue-cloudflare"
import { azureServiceBus } from "@better-apps/queue-service-bus"
import { amazonSqs } from "@better-apps/queue-sqs"

webhooks({
  encryptionKey: env.WEBHOOKS_KEY,
  queues: [amazonSqs({ accountId, credentials, templateUrl }), azureServiceBus(), cloudflareQueues()]
})
```

| Kind              | Package                                                                           | What the app needs                                                    | What a customer gives             |
| ----------------- | --------------------------------------------------------------------------------- | --------------------------------------------------------------------- | --------------------------------- |
| Amazon SQS        | [`@better-apps/queue-sqs`](../../../adapters/queue-sqs/README.md)                 | [An AWS account](../../../adapters/queue-sqs/README.md#setting-it-up) | A role for one queue              |
| Azure Service Bus | [`@better-apps/queue-service-bus`](../../../adapters/queue-service-bus/README.md) | Nothing                                                               | A connection string for one queue |
| Cloudflare Queues | [`@better-apps/queue-cloudflare`](../../../adapters/queue-cloudflare/README.md)   | Nothing                                                               | An API token                      |

The app doesn't have to run at any of them.

**A page asks which of them the app offers** with [`useWebhookQueueTypes`](hooks.md#the-hooks). That also has what an
organization needs to know to let the app in, such as the app's AWS account.

## What a customer does

### At Amazon

An admin at Globex wants bookings in an Amazon SQS queue:

1. At Amazon they make a standard queue, such as `bookings`, and copy its URL.
2. In the app's settings they add a webhook, choose a queue at Amazon, and paste the URL.
3. They press "Create the role at Amazon". Amazon opens with everything filled in, and they press "Create stack".
4. They copy the role's ARN from "Outputs", paste it in the app, and pick the events.
5. They press "Send test", and see the message in their queue.

In code, steps 2 and 4 are one call:

```ts
const made = await client.webhooks.create({
  queue: {
    type: "amazonSqs",
    queueUrl: "https://sqs.eu-west-1.amazonaws.com/111122223333/bookings",
    roleArn: "arn:aws:iam::111122223333:role/bookings"
  },
  events: ["booking.confirmed", "booking.cancelled"]
})
```

A queue that's encrypted with a key of their own needs one thing more. The role also has to be allowed
`kms:GenerateDataKey` and `kms:Decrypt` on that key. Amazon's own encryption needs nothing.

### At Azure

An admin at Globex wants bookings in an Azure Service Bus queue:

1. At Azure they make a queue, such as `bookings`, in a namespace of theirs.
2. On the queue's page they open "Shared access policies" and add one. They give it a name, such as `better-booking`,
   and select only "Send".
3. They open the policy and copy its "Primary connection string".
4. In the app's settings they add a webhook, choose a queue at Azure, paste it, and pick the events.
5. They press "Send test", and see the message in their queue.

In code, step 4 is:

```ts
const made = await client.webhooks.create({
  queue: { type: "azureServiceBus", connectionString },
  events: ["booking.confirmed", "booking.cancelled"]
})
```

A connection string has the namespace, the policy, its key, and the queue:

```text
Endpoint=sb://globex.servicebus.windows.net/;SharedAccessKeyName=better-booking;SharedAccessKey=…;EntityPath=bookings
```

### At Cloudflare

An admin at Globex wants bookings in a Cloudflare queue:

1. At Cloudflare they make a queue, such as `bookings`, and copy its queue ID and their account ID.
2. They make an API token with one permission, "Queues Edit", for that account only.
3. In the app's settings they add a webhook, choose a queue at Cloudflare, fill in the three, and pick the events.
4. They press "Send test", and see the message in their queue.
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

### What they get

- **The message is the same JSON** that [an address gets](spec.md#whats-sent), without a signature.
- **It can arrive more than once**, so their code keeps the ids it has handled. Order isn't promised either.
- **The queue has to be emptied in time.** Amazon keeps a message for 4 days, or up to 14 when the queue says so. At
  Azure the queue says how long. Cloudflare keeps it up to 14 days, and 24 hours on its free plan.
- **At Azure the message ID is the event's ID**, so a queue with duplicate detection drops one that arrives twice.

## What the role can do

At Amazon, the role can put messages in **one** queue, and nothing else. It can't read them.

- **The app's AWS account uses the role, so there's no key to give or store.** What Amazon gives the app for it ends
  after 15 minutes.
- **The role asks for an external ID**, which the app makes for each organization. An ARN isn't a secret, so another
  customer could enter Globex's queue and role as their own. The app then says that customer's external ID, and Amazon
  refuses.
- **So a role that also works without it is refused.** Before saving, the app tries the role with the external ID of a
  made-up organization too. A role that asks for `org:*` lets that one in, so it's refused as well.
- **It's the same for all of an organization's queues**, and it isn't a secret. Every answer about the queue has
  `{ type, queueUrl, roleArn }`.
- **Another queue needs a role of its own**, or a second line in the policy of this one.
- **When it stops working**, such as after somebody deleted it, the log shows a 403. Events wait and are tried again
  like any other, and after an hour the app gets [`destination.failing`](spec.md#telling-the-owner).

## What the connection string can do

At Azure, a policy on a queue is for that queue only. With only "Send" selected, it can put messages in it, and nothing
else.

- **One of the whole namespace is refused**, since it opens every queue in it. Every namespace comes with one,
  `RootManageSharedAccessKey`, and it can also delete them. A connection string that ends in `EntityPath` is from a
  policy on a queue.
- **The app can't see what else a policy can do.** When somebody also selected "Listen", the app could read the queue.
  So the settings page says to select only "Send".
- **The key is stored encrypted**, like [the secrets](spec.md#secrets), and tied to its destination. A request to Azure
  doesn't have it, only a token that it signed, which works for this queue and ends after 30 minutes.
- **It's never shown again.** Every answer has only `{ type, namespace, queueName, policyName }`.
- **Replacing it** takes no downtime, since a policy has two keys: enter the secondary connection string in the app,
  then regenerate the primary key at Azure. In the app that's a `PATCH` of the whole `queue`.
- **When it stops working**, such as after somebody regenerated the key, Azure answers 401. Events wait and are tried
  again like any other, the log shows the answer, and after an hour the app gets
  [`destination.failing`](spec.md#telling-the-owner). A 403 says something else: the queue is full.

## What the token can do

Cloudflare has no token for one queue. This one can read, change and delete **every** queue in the customer's account.
So the app's settings page tells them before they paste it:

> Create an API token with only the Queues Edit permission. Make one just for this: it can read, change, and delete
> every queue in your account. We store it encrypted, and never show it again.

And it offers the way without a token too, for whoever would rather not give one.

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

It works for any other queue too.

## How webhooks sends to a queue

|                              | Amazon SQS | Azure Service Bus | Cloudflare Queues |
| ---------------------------- | ---------- | ----------------- | ----------------- |
| Calls to a queue in a second | 10         | 5                 | 1                 |
| Events in a call             | 10         | 50                | 100               |
| The largest event            | 1 MiB      | 200 KB            | 127.9 KB          |
| A call that partly fails     | Can happen | All or none       | All or none       |

- **Events go together, and calls keep their distance.** Cloudflare lets a customer make 1,200 calls in 5 minutes, for
  everything they do there, and blocks all of them for 5 minutes after that. One call for each event would use that up
  at 4 events a second. Amazon has no such limit, and 10 calls a second keep one busy customer from taking all of the
  app's time. Azure gives a Standard namespace 1,000 credits a second for everything in it, and a small event takes one,
  so these limits take a quarter at most. A test, or an event that somebody sends again, doesn't wait for its turn.
- **So an event is in a Cloudflare queue about a second after it happened**, in one at Azure after a fifth of that, and
  in one at Amazon after a tenth. A first try waits that long, and takes along what happens in it.
- **"Too many" doesn't use up a try.** When a queue's service answers 429, the whole destination waits for as long as it
  says, new events too, and then goes on. That's never less than the time between two calls. It isn't an event's fault,
  and the log shows it as an attempt.
- **Everything else is as for an address**: the 8 tries, the pause after 3 days, and the log. Each event of a call has
  an attempt of its own.
- **An event that's too big is `failed` right away**, with `TOO_LARGE`, and the app gets `delivery.failed`. It doesn't
  say anything about the queue, so it doesn't count as refused.
  - An event about hundreds of people can be that big, such as `event.cancelled` for a full hall. An app that has those
    leaves out what its customers don't need in [`transform`](options.md#transform).
- **When the app itself can't send**, such as after its key at Amazon was deleted, events wait and no try is used up.
  The customer's queue isn't called failing, and `onError` hears of it.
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
  Settings extends Record<string, string> = Record<string, string>,
  Setup extends Record<string, string | null> = Record<string, string | null>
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
  /**
   * What an organization needs to know to let the app in, such as the app's account at its cloud. `listQueueTypes` has
   * it. Leave it out when there's nothing to know.
   */
  getSetup?(owner: { orgId: string | null }): Setup
  /**
   * Tries what `parse` made of the input, before it's saved. It throws a `BetterAppsError` with `INVALID_INPUT` when it
   * doesn't work. Leave it out when only sending something can tell.
   */
  check?(queue: QueueTarget<Settings>): Promise<void>
  /**
   * Puts messages in the queue, and returns what came back for each, in the same order. Each `body` is JSON, without
   * the characters U+FFFE and U+FFFF, which not every service takes. It throws a `QueueSetupError` when the app itself
   * can't send.
   */
  send(messages: readonly { id: string; body: string }[], to: QueueTarget<Settings>): Promise<readonly SendResult[]>
}

/** A customer's queue, and how to reach it. */
export type QueueTarget<Settings extends Record<string, string> = Record<string, string>> = {
  settings: Settings
  credentials: string | null
  /** Whose queue it is. It's `null` in an app without organizations, and for a queue that hears from all of them. */
  orgId: string | null
  destinationId: string
  /**
   * Makes a `POST` with the same checks as for an address: it goes to no private address, follows no redirect, and reads
   * the first 64 KB of the answer.
   */
  fetch: typeof fetch
  /** Ends when the time for the whole call is up. */
  signal: AbortSignal
}
```

- **`parse` lets nobody choose the host.** Cloudflare's two ids are 32 characters from `0` to `9` and `a` to `f`, and
  the host is always `api.cloudflare.com`. Amazon's queue URL has to be one of Amazon's, and only its region ends up in
  the host. Of Azure's connection string that's only the namespace's name, before `.servicebus.windows.net`. So nobody
  can point a queue at something else.
- **`Settings` is what a page can show of a queue**, such as `{ accountId: string; queueId: string }`. The hooks have it
  as the type of a destination's `queue`.
- **`Setup` is what a page can show of the app**, such as `{ accountId: string; externalId: string }`. It's for everyone
  in the organization, so it has no secrets.
- **`credentials` can be `null`**, for a cloud that gives access without a key, as Amazon does.
- **It's in `@better-apps/webhooks` and not in core**, as attachments has the type for storage and domains the one for
  hostnames. Core needs nothing for it.

## What was tested

The prototype sent to a made-up queue with Cloudflare's limits, and a clock that runs faster:

| What happens                                       | Calls            | An event was in the queue after           |
| -------------------------------------------------- | ---------------- | ----------------------------------------- |
| An event now and then                              | One each         | 1.2 seconds                               |
| 50 a second for 2 minutes                          | 120              | 0.7 seconds, and 1.2 at most              |
| 2,000 in one second                                | 20               | 65 seconds, and 74 at most                |
| The customer had used up their calls for 5 minutes | 4, and 2 refused | 3.6 minutes, and 6 at most. None was lost |

The feature's own tests use a made-up queue too. Those of
[`@better-apps/queue-cloudflare`](../../../adapters/queue-cloudflare/README.md) imitate Cloudflare's API, those of
[`@better-apps/queue-sqs`](../../../adapters/queue-sqs/README.md) Amazon's, with its signatures, and those of
[`@better-apps/queue-service-bus`](../../../adapters/queue-service-bus/README.md) Azure's, with its tokens.

On 2026-12-28 the example app, on a computer, sent a test and an `invoice.paid` to a real Cloudflare queue, one after
the other. Both were in the queue as JSON. Many events at once, and what happens when a real queue is deleted, are still
to be tried.

No real queue at Amazon or Azure got an event yet. On the same day, Amazon answered a request of its package with the
example key from its own documentation, and only refused that key.
