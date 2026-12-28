# @better-apps/queue-cloudflare

Lets an app's customers have [webhooks](../../features/webhooks/README.md) put in a
[Cloudflare queue](https://developers.cloudflare.com/queues/) of their own instead of sent to an address. The app needs
no Cloudflare account for it, and doesn't have to run there.

## Usage

```ts
import { cloudflareQueues } from "@better-apps/queue-cloudflare"
import { webhooks } from "@better-apps/webhooks"

webhooks({ encryptionKey: env.WEBHOOKS_KEY, queues: [cloudflareQueues()] })
```

A customer then adds a destination with a `queue`:

```ts
await client.webhooks.create({
  queue: { type: "cloudflareQueues", accountId, queueId, apiToken },
  events: ["booking.confirmed"]
})
```

- **`accountId` and `queueId`** have 32 characters each. The queue's name isn't its ID.
- **`apiToken`** needs the **Queues Edit** permission. It can read, change and delete every queue in the customer's
  account, since Cloudflare has no token for one queue. Tell them so before they paste it, and offer the
  [way without a token](../../features/webhooks/docs/queues.md#without-a-token).

## Behavior

- Each message is the JSON that an address gets, sent as `json`, so `message.body` is an object in the customer's
  Worker. It has no signature.
- Webhooks makes one call a second to a queue, with up to 100 events and 246 KB. Cloudflare allows 1,200 calls in 5
  minutes for everything a customer does there, so this takes a quarter of them at most.
- Cloudflare takes all events of a call or none, so each gets the same answer in the log.
- After a 429, webhooks leaves the queue alone for as long as `Retry-After` says. It doesn't use up a try.
- An event over 127.9 KB fails with `TOO_LARGE`. Cloudflare takes 128 KB, and counts up to 100 bytes of its own.
- Requests only go to `api.cloudflare.com`, whatever a customer fills in.
- The token is stored encrypted. It's in no answer, event, log or error.

[Queues](../../features/webhooks/docs/queues.md) has what a customer does, and what happens when a queue is down.
