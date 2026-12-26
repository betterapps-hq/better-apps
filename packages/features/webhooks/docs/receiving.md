# Receiving webhooks

An app also gets webhooks: Stripe says that an invoice is paid, GitHub that somebody pushed, a customer's shop that an
order came in. Webhooks takes them in: it checks who sent them, saves them, answers, and runs the app's code until that
works. This page has how, for both ways:

- **A source** is a service the app itself uses, such as its own Stripe account. Its secret is in the app's code.
- **A connection** is a customer's own system, such as Acme's shop. An admin at Acme adds it on a settings page, and
  webhooks keeps its secret.

What the system at the other end has to do when the app _sends_ one is on [another page](receivers.md).

## The app's own services

```ts
import { stripe } from "@better-apps/webhooks/sources"
import type Stripe from "stripe"

export const appWebhooks = webhooks({
  encryptionKey: env.WEBHOOKS_KEY,
  canManageSources: ({ actor }) => actor.roles.includes("staff"),
  sources: {
    stripe: stripe<Stripe.Event>({
      secret: env.STRIPE_WEBHOOK_SECRET,
      events: ["invoice.paid", "customer.subscription.deleted"],
      handle: async ({ event }) => {
        if (event.payload.type === "invoice.paid") {
          await extendPlan(event.payload.data.object)
        }
      }
    })
  }
})
```

At Stripe, the team enters the address `https://app.example.com/api/apps/webhooks/sources/stripe/events`. That's all.

1. A customer pays. Stripe calls the address, and has its answer as soon as the event is saved.
2. `handle` runs after that. It fails, since the plans are being changed at that moment.
3. Half a minute later it runs again, and works.
4. One day a new version of the app has a mistake, and 40 payments fail. The team fixes it and releases the app. Within
   an hour, all 40 are handled, and nobody had to ask Stripe for anything.

## A customer's own system

The app says which kinds of system its customers can connect, and what happens with what comes in:

```ts
shops: shopify({
  connections: true,
  events: ["orders/create"],
  handle: async ({ event }) => {
    const known = await addOrder({ orgId: event.orgId, order: event.payload })
    if (!known) {
      throw new EventRefusedError("Unknown product")
    }
  }
})
```

1. An admin at Acme chooses "Shopify" in the app's settings, and gets an address of their own.
2. They enter it in their shop, which shows what it signs with. They paste that secret in the app.
3. They press "Send test" in their shop. The app's page shows "Last received just now".
4. Each order now arrives with `orgId: "acme"`. One has a product the app doesn't know. The admin sees "Unknown product"
   in the log, adds the product and presses "Handle again".

**`event.orgId` comes from the connection, never from what was sent.** So a customer who knows only their own secret can
only reach their own organization.

- **An admin sees their own connections and their log**, with [`canManage`](options.md#the-type), as for destinations.
- **GitHub and some others ask for a secret instead of showing one.** Webhooks makes it then, and shows it once. A page
  finds out which it is from [`secretFrom`](api.md#what-comes-back).
- **When something's wrong, the page says what**: `lastRefusal` is `WRONG_SIGNATURE`, or `NO_SECRET` while nobody has
  pasted one yet.

## What happens to a request

1. **The body is read as it is**, up to 1 MB. Reading stops there, also when the sender says it's smaller.
2. **The signature is checked over those bytes**, in a way that takes as long for a wrong one as for a right one. When
   the sender signs the time too, a request from more than 5 minutes ago is refused.
3. **It's saved, and only then answered.** When it can't be saved, the answer is 500, and the sender tries again.
4. **The app's code runs after the answer**, so a slow `handle` never makes a sender give up. GitHub waits 10 seconds,
   and Shopify 5.
5. **What fails is tried again** after 30 seconds, then each time twice as long, up to every hour, for 3 days.

The sender gets one of these, with a sentence that says why. Most senders show it to whoever set them up:

| Answer | When                                                                    | Saved  |
| ------ | ----------------------------------------------------------------------- | ------ |
| 200    | It's new, it's been here before, or it's of a type the app doesn't want | If new |
| 400    | It's signed, but isn't JSON, or has no id or type that fits             | No     |
| 401    | It has no signature, a wrong one, or one that's too old                 | No     |
| 404    | There is no such source or connection                                   | No     |
| 413    | It's larger than `maxBodySize`                                          | No     |
| 500    | The database can't be reached                                           | No     |

**Refused requests aren't kept.** Anybody can send them, so a list of them could be filled by anyone. A connection keeps
only when the last one was and why, at most once a minute.

## When the app's code runs

- **Once for each event, nearly always.** Senders repeat themselves: Stripe says so, and every sender does when an
  answer gets lost. The same event is saved once, also when two arrive in the same moment.
- **It can run twice.** When a server stops halfway, nobody knows how far it was, so it runs again. So `handle` first
  looks whether it's been done, such as whether that invoice is paid already. `event.id` is the same each time.
- **Order isn't promised**, by senders neither. When the order matters, ask the sender for the latest state.
- **`EventRefusedError` says that trying again won't help.** The event is `failed` at once, with that sentence in the
  log. A customer reads it for their own connection.
- **Any other error goes to `onError`.** The log of a source shows its message. The log of a connection doesn't, since
  it's about the app's inside: it says "The app couldn't handle this."
- **After 3 days it's `failed`**, and the app gets [`receivedEvent.failed`](spec.md#webhooks-own-events).
- **It has 5 minutes**, and on Workers about 30 seconds. Work that takes longer goes in a [queue](#to-a-queue).
- **Each source is on its own.** When Stripe's 2,000 events fail, GitHub's don't wait for them.
- **When the sender repeats one that `failed`, it's handled again**, with new tries.

## To a queue

**The app's own queue** is one line. "Handled" then means that it's in the queue:

```ts
code: github({ secret: env.GITHUB_WEBHOOK_SECRET, handle: ({ event }) => env.CODE_EVENTS.send({ id: event.id }) })
```

When the queue refuses it, it's tried again like anything else. The message has only the id here, because a Cloudflare
queue takes 128 KB at most and GitHub sends up to 25 MB. The other side reads the rest:

```ts
const { receivedEvent } = await app.api.webhooks.getReceivedEvent({ receivedEventId: message.body.id })
```

**A customer's queue or address** can have them too. With `forward: true`, destinations can choose the source's events
like any other, as `<source>.<type>`:

```ts
shops: shopify({ connections: true, events: ["orders/create", "orders/paid"], forward: true })
```

Acme's admin adds a destination for their own [queue](queues.md) and picks `shops.orders.create`. Each order of their
shop then goes to that queue, with the same retries and log as everything else. A `/` becomes a `.`, as all event names
have.

- **It only goes to destinations of the organization it's from**, and to the app's own for all of them. For a connection
  that's known. For a source of the app's own, `getOrgId` says it:

  ```ts
  billing: stripe<Stripe.Event>({
    secret: env.STRIPE_WEBHOOK_SECRET,
    events: ["invoice.paid"],
    forward: true,
    getOrgId: ({ event, db }) => findOrgOfCustomer(db, event.payload)
  })
  ```

- **`forward` needs `events`**, so nothing goes out by surprise.
- **It works with and without `handle`.** What was handed on isn't handed on twice when `handle` fails after it.
- **It can't go round in circles.** Each round makes the name longer, and a source only takes the names it lists.

## The kinds of source

| Source             | For                                                        | What's signed     | Time | The event's id            | Its type                    |
| ------------------ | ---------------------------------------------------------- | ----------------- | ---- | ------------------------- | --------------------------- |
| `stripe`           | Stripe                                                     | Time and body     | Yes  | `id` in the body          | `invoice.paid`              |
| `github`           | GitHub                                                     | The body          | No   | `X-GitHub-Delivery`       | `issues.opened`, and `push` |
| `shopify`          | Shopify                                                    | The body          | No   | `X-Shopify-Webhook-Id`    | `orders/create`             |
| `standardWebhooks` | Everyone who follows it, or sends with Svix, as Clerk does | Id, time and body | Yes  | `webhook-id` or `svix-id` | `type` in the body          |

`standardWebhooks` also takes what another app with Better Apps sends.

**Any other sender** is a few lines. This is for one that signs the body and nothing else:

```ts
import { defineSource, isSigned, SourceError } from "@better-apps/webhooks/sources"

export const acmePay = defineSource("acmePay", async ({ headers, body, secrets }) => {
  const signature = headers.get("x-acme-signature") ?? ""
  const matches = await Promise.all(secrets.map((secret) => isSigned({ secret, body, signature, encoding: "hex" })))
  if (!matches.includes(true)) {
    throw new SourceError("WRONG_SIGNATURE")
  }
  const payload = JSON.parse(new TextDecoder().decode(body))
  return { id: payload.eventId, type: payload.event, payload }
})
```

- **`secrets` is a list**, since two can count while one is being changed.
- **`isSigned` compares in constant time.** Comparing with `===` tells an attacker how much of it was right.
- **It can answer something else** by returning a `Response`, such as the `challenge` that Slack asks for once.
- **It can keep headers** for `handle`, by returning them as `headers`. Shopify's keeps the name of the shop. The others
  aren't saved, since they can hold secrets.

## Changing a secret

- **A source** takes a list, and any of them counts: `secret: [env.NEW_SECRET, env.OLD_SECRET]`. After changing it at
  the sender, take the old one out.
- **A connection** gets the new one on its page. The old one counts for 24 more hours, or for as long as
  `keepPreviousHours` says.
- **A source without its secret doesn't start.** A missing environment variable would otherwise be found by whoever
  tries an empty secret first.

## Events that never came

A sender gives up at some point: GitHub after one try, Shopify after 4 hours, Stripe after 3 days. An app that was away
for longer asks the sender what it missed, and hands it over:

```ts
for await (const missed of listStripeEvents({ since: lastWeek })) {
  await app.api.webhooks.receive({ source: "stripe", id: missed.id, type: missed.type, payload: missed })
}
```

What came in before is skipped, so it's safe to ask for too much. Stripe and Shopify both advise a job like this for
what matters most.

## Trying it out

- **On your own computer**, the sender's own tool passes them on, such as
  `stripe listen --forward-to localhost:3000/api/apps/webhooks/sources/stripe/events`. Any sender works with a tunnel,
  such as cloudflared or ngrok.
- **In a test**, `app.api.webhooks.receive` does what a signed request does, waits for `handle`, and returns how it
  went. A sender can't call it: it's for server code only.
- **In the app**, "Handle again" runs one more time with the same payload.

## What isn't covered

- **GitHub and Shopify sign only the body.** The id, the type and the shop's name are in headers that aren't signed.
  Somebody who gets hold of a whole request could send it again with another id, and it would count as new. That takes
  reading along on an encrypted connection, or a log that keeps bodies and signatures.
- **A customer can send a lot through a connection**, and each of them is a row. `maxPerOrg` limits how many connections
  there are. How many requests a minute one address takes is for the app's own firewall, as for every address it has.
- **The payload isn't checked beyond the signature.** A signed event says who sent it, and not that it makes sense. A
  connection's payload is what a customer chose to send, so `handle` checks it like any form.
- **Senders that check an address with a `GET`**, as Meta does, or that don't send JSON, need a route of the app's own.

## Compared with others

| What                 | Here                                   | [Svix Ingest][ingest]                | [Hookdeck][hookdeck]                                | By hand, as [Stripe][stripe] advises |
| -------------------- | -------------------------------------- | ------------------------------------ | --------------------------------------------------- | ------------------------------------ |
| Runs                 | In the app, on its own database        | As a service in front of the app     | As a service in front of the app                    | In the app                           |
| Repeats              | Skipped for as long as the log is kept | Its pages don't say                  | Skipped within an hour at most, if somebody sets it | The app keeps the ids                |
| Answers before work  | Yes                                    | Yes                                  | Yes                                                 | The app adds a queue                 |
| The app's code fails | Tried again for 3 days                 | Tried again                          | Tried again, up to 50 times                         | The sender tries again               |
| Again by hand        | One at a time, from the log            | One, or all that failed since a time | One, or many at once                                | At the sender                        |
| Refused requests     | The sender sees why, a connection too  | In a list                            | In a list                                           | The app logs them                    |
| Customers' own       | Connections, with hooks for a page     | The app makes a source for each      | The app makes a source for each                     | The app builds it                    |

[ingest]: https://docs.svix.com/ingest/receiving-with-ingest
[hookdeck]: https://hookdeck.com/docs
[stripe]: https://docs.stripe.com/webhooks

An app that gets hundreds of webhooks a second, or that has to take them in while its own database is away, is better
off with one of those in front of it.
