# @better-apps/queue-service-bus

Lets an app's customers have [webhooks](../../features/webhooks/README.md) put in an
[Azure Service Bus](https://learn.microsoft.com/azure/service-bus-messaging/) queue of their own instead of sent to an
address. The app needs no Azure account for it, and doesn't have to run there.

## Usage

```ts
import { azureServiceBus } from "@better-apps/queue-service-bus"
import { webhooks } from "@better-apps/webhooks"

webhooks({ encryptionKey: env.WEBHOOKS_KEY, queues: [azureServiceBus()] })
```

A customer then adds a destination with a `queue`:

```ts
await client.webhooks.create({
  queue: { type: "azureServiceBus", connectionString },
  events: ["booking.confirmed"]
})
```

**`connectionString`** is the one of a policy on the queue itself, with only **Send**. It ends in the queue's name, as
`EntityPath`. [What a customer does](../../features/webhooks/docs/queues.md#at-azure) has where to find it.

- **One of the whole namespace is refused**, since it opens every queue in it.
- **What the policy can do isn't checked.** Azure doesn't say. Tell customers to select only **Send**, or the app could
  read the queue too.

## Behavior

- Each message is the JSON that an address gets, as its body. It has no signature. Its message ID is the event's ID, so
  a queue with duplicate detection drops one that arrives twice.
- Webhooks makes up to 5 calls a second to a queue, with up to 50 events and 200 KB. Azure gives a Standard namespace
  1,000 credits a second for everything in it, and a small message takes one, so this takes a quarter of them at most.
- Azure takes all events of a call or none, so each gets the same answer in the log.
- When Azure says that there are too many requests, webhooks waits and tries again. It doesn't use up a try.
- An event over 200 KB fails with `TOO_LARGE`. Azure takes 256 KB with everything around it, and more only in its
  Premium tier.
- A 401 means that the key no longer works. A 403 means that the queue is full.
- When Azure says that the queue is gone, with a 410, webhooks turns the destination off.
- Requests only go to `<namespace>.servicebus.windows.net`. Azure in China and for the US government isn't supported.
- The key is stored encrypted, and signs a token for each request that ends after 30 minutes. It's in no answer, event,
  log, or error.
- A queue with sessions turned on doesn't take these messages, since they belong to none.

[Queues](../../features/webhooks/docs/queues.md) has what a customer does, and what happens when a queue is down.
