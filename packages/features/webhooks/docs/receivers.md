# What a receiver does

What the system at the other end has to do with the webhooks an app sends. An app can show this page to its customers,
or take from it what they need. How the app itself gets webhooks is on [another page](receiving.md).

## The rules

- **Check the signature** with the secret from the app's settings, before anything else. Use the body as it arrived. One
  that was parsed and written again has other bytes, and never matches.
- **Answer from 200 to 299 within 15 seconds.** Anything else counts as refused, a redirect too. Do long work
  afterwards.
- **Expect the same event again.** Its `id` stays the same, so keep the ids you've handled.
- **Don't count on the order.** `timestamp` says when it happened.
- **Answer 204 to a `type` you don't know**, such as `webhook.test`. The app may send new types later.
- **Don't act on an event with `isTest: true`.** Somebody pressed "Send a test", and its data is made up. Check it like
  any other, and answer 204.
- **Answer 410 when you never want anything again.** The app then turns the destination off.
- **After somebody rotates the secret in the app**, both work for 24 hours, unless they chose otherwise. Put in the new
  one within that time, and remove the old.

## When your system is down

- **Each event is tried 8 times over 3 days.** What you refuse after that is `failed` in the app's log, where somebody
  can send it again.
- **What waits arrives soon after you're back**, with the next event. To get it at once, press "Send a test".
- **After 3 days without an answer from 200 to 299, the app pauses.** Your events wait, and somebody has to turn the
  destination on again in the app's settings.
- **Events are kept for 30 days.** What still waits after that is gone.

An app can set other numbers.

## With Express

Any [Standard Webhooks](https://www.standardwebhooks.com) library can check a request. This is its JavaScript package:

```ts
import express from "express"
import { Webhook } from "standardwebhooks"

const server = express()
const webhook = new Webhook(process.env.WEBHOOK_SECRET)

// Before express.json(), which would parse the body
server.post("/hooks", express.raw({ type: "application/json" }), async (request, response) => {
  let event
  try {
    event = webhook.verify(request.body, request.headers)
  } catch {
    response.sendStatus(400)
    return
  }
  if (event.type === "booking.confirmed" && !event.isTest) {
    await addOrder(event)
  }
  response.sendStatus(204)
})
```

There are libraries for Python, Go, Ruby, PHP, Java, C# and more. They all check it the same way.

## With a `Request`

`@better-apps/webhooks` has a function for receivers that get a standard `Request`, as in Next.js, Hono and Cloudflare
Workers. It's meant for the app's own systems, which already have the package:

```ts
import { verifyWebhook, WebhookVerificationError } from "@better-apps/webhooks/verify"
import { env } from "./env"

export async function POST(request: Request) {
  try {
    const event = await verifyWebhook(request, env.WEBHOOK_SECRET)
    if (event.type === "booking.confirmed" && !event.isTest) {
      await addOrder(event)
    }
    return new Response(null, { status: 204 })
  } catch (error) {
    if (error instanceof WebhookVerificationError) {
      return new Response(null, { status: 400 })
    }
    throw error
  }
}
```

- It checks the signature and the time, and returns the event. Anything else throws a `WebhookVerificationError` with a
  `code`: `MISSING_HEADERS`, `WRONG_SIGNATURE` or `TOO_OLD`.
- A request that was signed more than 5 minutes ago is too old, so one that somebody recorded can't be sent again later.
  `toleranceSeconds` changes that.
- An app that uses webhooks itself doesn't need it. [`standardWebhooks`](receiving.md#the-kinds-of-source) does the
  same, and saves the event and tries again too.
- It takes a list of secrets too, for a receiver that changes over from one to the next. One that isn't a secret doesn't
  get in the way of the others, and with only those it throws an ordinary error.
- A receiver in the app's own code base gets [typed events](hooks.md#where-the-types-come-from).

## From a queue

A message in a [queue](queues.md) is the same JSON, without a signature. The rules about repeats, order, tests and
unknown types are the same.

## Testing it

In the app's settings, "Send a test" sends a made-up event of the type you pick, and shows what your system answered.

On your own computer, the app refuses `localhost`, since it can't reach it. A tunnel, such as cloudflared or ngrok,
gives it an address for as long as you test.
