# Webhooks spec

`@better-apps/webhooks` tells other systems when something happens in an app. When a booking is confirmed or a run is
approved, it sends a signed request to every address that asked for it, tries again when one doesn't answer, and keeps a
log of what was sent and what came back.

**Status (2026-12-26):** a draft that waits for approval. Nothing of it is built, in core either. The
[tables](tables.md), the [API](api.md) and the [hooks](hooks.md) have pages of their own, and [options](options.md) has
the type of everything an app can set. [What was tested](#what-was-tested) says what a prototype showed.

## In brief

- **An endpoint is an address that gets events.** An organization adds its own, such as its order system, and chooses
  the events. The app can have endpoints too, which hear from every organization.
- **It already knows the events.** Each feature says which of its events can leave the app, so `booking.confirmed` and
  `comment.created` can be chosen as soon as scheduling and comments are on. An app's own events join in the same way.
- **Nothing is lost.** An event is saved in the same write as the change it's about. When a receiver is down, what's
  meant for it waits, for days if it has to.
- **A slow or broken receiver only holds up itself.**
- **Every request is signed**, the way [Standard Webhooks](https://www.standardwebhooks.com) describes, so a receiver
  can check it with one function, in any language.

**Webhooks decides** who gets an event, when to try again, when to stop, and what counts as delivered. **The app
decides** who may manage endpoints, which events can be chosen, what's in them, and whom to tell when one breaks.

| Word         | Means                                                                                    |
| ------------ | ---------------------------------------------------------------------------------------- |
| **Event**    | Something that happened, such as `booking.confirmed`, with its data                      |
| **Endpoint** | Where events go: an address, or a queue of the app's. It has its own secret and events   |
| **Delivery** | One event on its way to one endpoint: `pending`, `delivered` or `failed`                 |
| **Attempt**  | One try of a delivery, with what came back and how long it took                          |
| **Secret**   | What the app signs an endpoint's requests with. The receiver has it too, and nobody else |
| **Run**      | One call of `app.deliverEvents()`, which an app makes every minute from a scheduled job  |

## Two examples

### A customer connects their own system

A booking app turns the feature on:

```ts
const app = createBetterApps({
  database,
  identity,
  features: [
    scheduling(),
    webhooks({
      encryptionKey: env.WEBHOOKS_KEY,
      canManage: ({ actor }) => actor.roles.includes("admin")
    })
  ]
})
```

1. An admin at Acme opens the app's settings, enters `https://orders.acme.com/hooks` and picks `booking.confirmed` and
   `booking.cancelled`. The page shows a secret, once. The admin puts it in Acme's order system.
2. They press "Send a test". The page shows "200, in 84 ms".
3. A customer books. Acme's order system hears of it within a second.
4. One night the order system is down. Each booking of that night waits. When the system is back at 08:00, all of them
   arrive.
5. A week later one booking is missing in their system. The admin finds it in the log, sees that their system answered
   `400` with "Unknown product", fixes the product and presses "Send again".

Acme never sees an event of another organization.

### The app tells its own systems

The team behind the app wants every booking of every customer in their data warehouse. That's an endpoint too, made by
the app's own code:

```ts
const { endpoint, secret } = await app.api.webhooks.create({
  url: "https://ingest.warehouse.example/bookings",
  events: ["booking.confirmed", "booking.cancelled"],
  allOrgs: true
})
```

With `queue: "warehouse"` in place of the `url`, the events go to [a queue](#queues) instead.

## What happens to an event

1. A feature makes a change and emits its event. Both are saved together, as [core](#what-core-needs) does today.
2. Webhooks finds the endpoints that are for that organization and chose that event. It saves the event once, and a
   delivery for each endpoint. When nobody chose it, nothing is saved.
3. The first tries start right away, after the page has its answer. So a slow receiver never slows down the app.
4. What didn't arrive waits for its [next try](#when-a-receiver-doesnt-answer). A run every minute makes those.

An event reaches a receiver **at least once**. When a server stops halfway, nobody knows whether the receiver had it, so
it's sent again, with the same `id`. A receiver that must not do something twice keeps the ids it has handled.

**Order isn't promised.** A first try that fails arrives after the events that came later. Each event says when it
happened in `timestamp`, and a receiver that needs the latest state asks the app for it.

**Silent changes aren't sent**, such as those of an import that server code marks
[`silent`](../../../core/better-apps/README.md). Otherwise moving 10,000 old bookings into the app would send 10,000
webhooks.

## Which events

A feature says which organization an event is about, and that's what lets it leave the app. The rest are the features'
own timers and removals. They stay inside, and nobody can choose them.

| Feature     | Events that can be chosen                                                                             | Restricted                                                  |
| ----------- | ----------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| Scheduling  | `booking.*`, `event.*`, `series.*`, `eventType.*`, `waitlist.*`, `attendee.*` and `attendance.marked` |                                                             |
| Approvals   | `run.*`, `step.*`, `response.*`, `assignment.*` and `flow.*`                                          |                                                             |
| Comments    | `thread.*` and `comment.*`                                                                            | In a thread that only some people see, such as staff        |
| Attachments | `file.*`, `attachment.*` and `attachments.reordered`                                                  |                                                             |
| Reactions   | `reaction.added` and `reaction.removed`                                                               |                                                             |
| Domains     | `domain.*` and `primary.changed`                                                                      |                                                             |
| Short links | `link.*`                                                                                              | When the event has an address that lets anyone see a record |
| The app     | [Its own](#an-apps-own-events)                                                                        | What the app says                                           |

- **An endpoint names its events, or takes all of them with `["*"]`.** All means also those of a feature that's added
  later.
- **A name belongs to one feature.** When two features send out an event with the same name, the app doesn't start, and
  the error says which.
- **`isOffered` leaves out events that nobody should choose**, such as `link.clicked` in an app with millions of clicks.
- **Restricted events aren't sent** unless the app's `canReceive` says so. An organization's order system shouldn't get
  what's said in a thread for staff.
- **Everything else goes to every endpoint of the organization that chose it**, also when some of its people can't see
  that record. An app where that matters says so in `canReceive`, such as when only finance may see invoices.

### An app's own events

An app that wants to send `invoice.paid` declares it like a feature does:

```ts
const invoices = defineFeature({
  id: "invoices",
  events: {
    "invoice.paid": defineEvent<{ invoice: Invoice }>({ getOrgId: ({ invoice }) => invoice.orgId })
  },
  actions: { pay }
})
```

## What's sent

```http
POST /hooks HTTP/1.1
Host: orders.acme.com
Content-Type: application/json
User-Agent: BetterApps-Webhooks
Webhook-Id: 7f1c2a9e-5b0d-4a53-9f0e-1f6f3a2b8c11
Webhook-Timestamp: 1798542000
Webhook-Signature: v1,K5oZfzN95Z9UVu1EsfQmfVNQhnkZ2pj9o9NDN/H/pI4=

{
  "id": "7f1c2a9e-5b0d-4a53-9f0e-1f6f3a2b8c11",
  "type": "booking.confirmed",
  "timestamp": "2026-12-29T11:00:00.000Z",
  "orgId": "acme",
  "author": { "type": "user", "userId": "u_alex" },
  "data": { "booking": { "id": "b_81", "name": "Sam Rivera" }, "events": [], "people": [], "fromWaitlist": false }
}
```

- **`id` is the same in every try**, and for every endpoint that gets the event.
- **`timestamp` is when it happened.** The `Webhook-Timestamp` is when this try was signed.
- **`author` is who did it**, or `null`. A receiver that writes back to the app can skip what it did itself, so two
  systems don't keep answering each other.
- **`data` is what the event holds for the app's own code**, with dates as text. An app that promises its customers a
  shape of its own, or wants to leave something out, makes it in [`transform`](options.md#transform). So an update of a
  feature never changes what customers get.

## Checking a webhook

A receiver written in JavaScript uses the same package:

```ts
import { verifyWebhook } from "@better-apps/webhooks/verify"
import { env } from "./env"

export async function POST(request: Request) {
  const event = await verifyWebhook(request, env.WEBHOOK_SECRET)
  if (event.type === "booking.confirmed") {
    await addOrder(event)
  }
  return new Response(null, { status: 204 })
}
```

- It checks the signature and the time, and returns the event. Anything else throws a `WebhookVerificationError` with a
  `code`: `MISSING_HEADERS`, `WRONG_SIGNATURE` or `TOO_OLD`.
- A request that was signed more than 5 minutes ago is too old, so one that somebody recorded can't be sent again later.
  `toleranceSeconds` changes that.
- It takes a list of secrets too, for a receiver that changes over from one to the next.
- A receiver in the app's own code base gets typed events with
  [`verifyWebhook<WebhookEventOf<typeof app>>(…)`](hooks.md#where-the-types-come-from).
- **In other languages**, a receiver uses one of the [Standard Webhooks](https://www.standardwebhooks.com) libraries,
  for Python, Go, Ruby, PHP, Java, C# and more. The signature is the same.

## When a receiver doesn't answer

Only an answer from 200 to 299 within 15 seconds counts as delivered. A redirect doesn't, since following one could lead
anywhere.

**One event is tried 8 times over 3 days**: right away, and then after 30 seconds, 5 minutes, 1 hour, 3 hours, 8 hours,
24 hours and 36 hours. Each wait is up to a tenth longer, picked at random, so a receiver that comes back doesn't get
everything in the same second. A receiver that sends `Retry-After` gets at least that long, up to a day.

What happens then depends on what else the endpoint accepts:

| The endpoint         | Means                                       | So                                                                            |
| -------------------- | ------------------------------------------- | ----------------------------------------------------------------------------- |
| Accepts other events | The receiver works, but not for this event  | This delivery is `failed`, and the app gets `delivery.failed`                 |
| Accepted nothing     | The receiver has been down for those 3 days | The endpoint is `paused`, its events wait, and the app gets `endpoint.paused` |
| Answers `410 Gone`   | The receiver says it's gone for good        | The endpoint is `disabled` at once, and the app gets `endpoint.disabled`      |

**A receiver that's down is asked less often.** After 5 minutes in which it accepted nothing, new events no longer get a
first try of their own. One event at a time is tried instead, first every minute and later every 10 minutes. When one
arrives, the rest follow. So a dead receiver with 10,000 events costs a few hundred requests and not 80,000.

An event that already failed a few times keeps the time of its own next try. After a night in which the receiver was
down, most events arrive within 10 minutes, and the few that were tried most can take hours. "Send again" doesn't wait.

### On, paused or off

| Status     | Sends | New events   | Set by                                                  |
| ---------- | ----- | ------------ | ------------------------------------------------------- |
| `enabled`  | Yes   | Are sent     | A manager                                               |
| `paused`   | No    | Wait         | A manager, or webhooks after 3 days without any success |
| `disabled` | No    | Are left out | A manager, or webhooks after a `410`                    |

Turning an endpoint on again sends what waited, with all 8 tries ahead of it. What happened while it was `disabled` was
never kept.

A `paused` endpoint keeps what waits for as long as [the log](#the-log) does, which is 30 days. One that webhooks paused
and that nobody turned on by then becomes `disabled`, so an endpoint that everyone forgot doesn't collect events
forever.

### Telling the owner

Webhooks sends no emails. The app listens, and tells whoever added the endpoint in its own way:

```ts
on: {
  webhooks: {
    "endpoint.paused": ({ data: { endpoint } }) => emailUser(endpoint.createdBy, endpointPaused(endpoint))
  } satisfies EventHandlers<WebhooksEventData>
}
```

## The log

Every delivery is in the log for 30 days, with the exact data that was sent. Every attempt has when it was, how long it
took, and the status and the first 1 KB of what came back, or why nothing did.

- **"Send again" sends one delivery now**, whatever its status, and shows the result. It doesn't use up a try. When it
  works, the delivery is `delivered`.
- **"Send a test" sends `webhook.test`** with empty data to one endpoint, also when that's `paused` or `disabled`, so
  someone can check their receiver before turning it on. It's tried once.
- **Whoever can manage an endpoint can read its log.** There's no separate right to read it, since the log shows no more
  than what the endpoint gets.
- **`retentionDays` sets how long it's kept.** An event goes with its deliveries and attempts, also when it's still
  waiting for a paused endpoint.

## Queues

An app can send events to a queue of its own instead of an address. A queue takes events faster than most receivers do,
and a Worker reads from it whenever it's ready.

```ts
import { cloudflareQueue } from "@better-apps/queue-cloudflare"

webhooks({ encryptionKey: env.WEBHOOKS_KEY, queues: { warehouse: cloudflareQueue({ queue: env.WAREHOUSE }) } })

await app.api.webhooks.create({ queue: "warehouse", events: ["*"], allOrgs: true })
```

- A queue gets the same `{ id, type, timestamp, orgId, author, data }`, without a signature, since only the app can
  write to its own queue.
- Only the app's own server code can choose one. A customer never sees that there are queues.
- Retries, the log and pausing work the same. An event that's too big for the queue, which is over 128 KB on Cloudflare,
  is `failed` right away.

## Security

### Who can do what

- **`canManage` decides who adds, changes and removes endpoints, reads the log and sends again**, for their own
  organization. Without it, that's people with the role `owner` or `admin`, as in [domains](../../domains/README.md).
- **Someone who asks for an endpoint they can't manage gets a 404**, as if it weren't there. That goes for one of
  another organization, and for a member without the right.
- **Endpoints for all organizations are only for the app's own server code.** Browsers can't make, list or read one.
- **In an app without organizations, an endpoint gets everybody's events.** So only the people who run that app should
  manage them, and the default gives that right to nobody who isn't an `owner` or `admin`.

### Secrets

- An endpoint gets its own secret of 32 random bytes, which starts with `whsec_`. It's shown once, when it's made.
- It's stored encrypted, with AES-GCM and the app's `encryptionKey`. A copy of the database alone doesn't let anyone
  sign a webhook. Each is tied to its endpoint, so a row that's copied to another endpoint can't be read.
- **Replacing a secret takes no downtime.** The new one is shown once, and for 24 hours every request is signed with
  both. When a secret has leaked, `keepPreviousHours: 0` stops the old one at once.
- **Replacing the `encryptionKey`** works by passing a list, the new one first. The others only read what they once
  stored.

### Where requests can go

Someone who adds an endpoint makes the app's server send a request to an address they choose. Without limits, they could
reach what only the server can, such as the cloud's metadata address, and read the answer in the log.

- **Only `https://`, a full hostname, and no user name or password.** An IP address, `localhost`, or a name that only
  means something inside a network, such as `db.internal`, is refused when it's entered.
- **On Node, every address is checked right before connecting.** The sender looks the hostname up itself, refuses when
  any answer is private, and connects to the answer it checked. A hostname that points somewhere else a second later
  changes nothing.
- **On Cloudflare Workers, Cloudflare refuses private addresses.** One gap is left: a request to a hostname in the app's
  own zone skips Cloudflare's own checks, such as Access. The compatibility flag `global_fetch_strictly_public` closes
  it, and webhooks refuses to send without that flag.
- **Redirects are never followed.** Only the first 1 KB of an answer is read, and the time limit covers all of it.
- **For local development**, `allowLocalAddresses: true` allows `http://localhost:4000`.

### What an event gives away

- An endpoint only gets events of its own organization.
- [Restricted events](#which-events) aren't sent by default.
- The endpoint's `url` can hold a secret of its own, as Slack's and Zapier's do. So only managers see it, and it's in
  none of the errors.

### What isn't covered

- **An app limits how often people can press "Send a test" and "Send again"**, as with
  [other calls](../../domains/README.md) that make requests. Otherwise someone can use the app to bother an address that
  isn't theirs.
- **Nobody checks that an address belongs to whoever enters it.** A receiver that doesn't know the secret ignores what
  it gets, and one that refuses everything is asked less and less and then paused.

## Webhooks' own events

| Event               | When                                                  | Carries                |
| ------------------- | ----------------------------------------------------- | ---------------------- |
| `endpoint.created`  | Someone added one                                     | `endpoint`             |
| `endpoint.updated`  | Someone changed its address, events, text or status   | `endpoint`, `changed`  |
| `endpoint.removed`  | Someone removed it                                    | `endpoint`             |
| `endpoint.paused`   | It accepted nothing for 3 days                        | `endpoint`             |
| `endpoint.disabled` | It answered `410`, or nobody turned it on for 30 days | `endpoint`, `reason`   |
| `secret.rolled`     | Someone replaced its secret                           | `endpoint`, `secretId` |
| `secret.removed`    | Someone removed an old secret before its time         | `endpoint`, `secretId` |
| `delivery.failed`   | One event ran out of tries while others arrived       | `endpoint`, `delivery` |

`changed` has the names of the fields. `reason` is `gone` or `unattended`. An event never holds a secret.

**A webhook about webhooks can't loop, since there is none.** These events don't say which organization they're about,
so they stay inside the app, and no endpoint can choose them. A `delivery.failed` that's sent to an endpoint that fails
would otherwise make the next one.

## Removing things

- **An endpoint** is gone from every page at once, with its secrets, and gets nothing more. Its log goes with it, a part
  at a time when it's long.
- **An organization**: the app calls `removeOrganization({ orgId })` until it says `done`. Its endpoints and their logs
  go, and so do its events in the logs of endpoints for all organizations.
- **A person**: `removeUser({ userId })` takes their id off the endpoints they added. The endpoints stay, since they
  belong to the organization. Events that name them go with the log, after 30 days at most.

## Load and failure

- **Many endpoints for one event.** The event is saved once, with one small row for each endpoint. The first 20 are
  tried right away, and the next run does the rest.
- **Many events for one endpoint.** While it answers, each event gets its own first try as it happens, so they don't
  wait for each other. When many wait, such as after a pause, a run sends 3 at a time to that endpoint, and goes on with
  the next endpoint when one fails.
- **Many dead endpoints.** At most half of what a run sends at the same time goes to endpoints that are failing. So the
  others always have room.
- **Two runs at once**, or a run and a first try, don't send the same thing: each delivery is taken by one of them, for
  a minute. When that one stops halfway, the next run takes it over.
- **A run starts nothing new after 30 seconds**, so runs don't pile up. What's left is for the next one.

| Platform           | Limit                                                | So                                                                                          |
| ------------------ | ---------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Workers            | 6 connections that wait for an answer                | 6 requests at a time. Elsewhere it's 50, and `maxConcurrentSends` changes both              |
| Workers            | About 30 seconds of work after a page has its answer | The first tries fit. One that's cut off is made again by a run                              |
| Workers, free plan | 50 requests to other servers in one call or run      | When the platform refuses one more, the run stops, and nothing counts as a failed try       |
| D1                 | One thing at a time, 100 values in a statement       | No write is long. An event with 1 endpoint takes 8 statements, and with 10 endpoints 26     |
| D1                 | 10 GB                                                | 1 million events of 1 KB take about 1 GB for as long as the log is kept                     |
| PostgreSQL, MySQL  | Changes to the same row wait for each other          | An endpoint that's busy and healthy is written to about twice a minute, not for every event |
| Node               | A page waits for work that nobody takes over         | Pass `waitUntil`, as below. Without it, the first try is made by the next run               |

On Node, one line lets the first tries go out right away. When the server stops before they're done, the next run makes
them:

```ts
app.handler(request, { waitUntil: (work) => void work })
```

## With the other features

- **[Domains](../../domains/README.md), [short links](../../short-links/README.md) and the rest** need nothing from the
  app. They say which events can leave, and webhooks finds them.
- **Email isn't part of this.** Webhooks tells the app that an endpoint is paused, and the app sends the email. Neither
  needs the other.
- **An app without webhooks pays nothing for it.** Events that nobody listens for aren't saved, as today.

## What core needs

Five small things, each for any feature and not only for this one:

1. **An event says which organization it's about**, and whether it's restricted. It's worked out from the event's data
   when it's delivered, so there's no new column. An event that doesn't say stays inside the app.

   ```ts
   "comment.created": defineEvent<CommentEventData>({
     getOrgId: ({ orgId }) => orgId,
     isRestricted: ({ thread }) => thread.visibility !== "default"
   })
   ```

   An empty text counts as `null`, since that's how some features keep "no organization".

2. **`onAny` on a feature hears every event that says whose it is**, whatever feature it's from. `filter` leaves some
   out, so they aren't saved for it. Its handler gets the event with its `orgId` and `isRestricted`. An action gets the
   list of those events as `context.eventTypes`. Without `onAny` in any feature, nothing changes.

   ```ts
   onAny: { filter: ({ feature, type }) => boolean, handle: (event, context) => Promise<void> }
   ```

3. **`deliver` on a feature is its own work in each run**, after the events. So an app needs one scheduled job for all
   its features, and a feature that has something to do later can keep it in a table of its own.

4. **`context.waitUntil` in an event handler**, so work that takes long, such as a request to another server, doesn't
   hold up the other features' handlers. It's missing when the platform has none, and the feature leaves that work for
   the next run.

5. **`QueueAdapter`, the slot that `queue-` adapters fill.** It comes with [the last part](#build-order).

   ```ts
   interface QueueAdapter {
     id: string
     /** The largest message it takes, in bytes. */
     maxMessageBytes: number
     send(messages: readonly { id: string; body: unknown }[]): Promise<void>
   }
   ```

Then each feature adds `getOrgId` to the events in [the table](#which-events), which is one line for each.

**A queue isn't used to do the sending.** Core's own table and a run every minute are enough for that, and they work on
every platform. A queue that wakes up a sender can come later behind the same slot, without a change for apps.

## Compared with others

| What                   | Here                                              | [Svix][svix]                 | [Hookdeck Outpost][outpost]                                   | [Stripe][stripe]           | [GitHub][github]   |
| ---------------------- | ------------------------------------------------- | ---------------------------- | ------------------------------------------------------------- | -------------------------- | ------------------ |
| An address             | `endpoint`                                        | `endpoint`                   | `destination`                                                 | `webhook_endpoint`         | `hook`             |
| Tries                  | 8 over 3 days                                     | 8 over 28 hours              | Set by whoever runs it                                        | Up to 3 days               | 1                  |
| A receiver that's down | Paused after 3 days. Its events wait              | Disabled after 5 days        | Disabled after a number of failures, if whoever runs it likes | Retries end after 3 days   | Send again by hand |
| Off, and on again      | `paused` keeps events, `disabled` leaves them out | Send again from a time on    | Send again by hand                                            | Send again by hand         | Send again by hand |
| Signature              | Standard Webhooks                                 | Standard Webhooks            | Its own, or Standard Webhooks                                 | Its own                    | Its own            |
| A new secret           | Shown once. Both work for 24 hours                | Both work for 24 hours       | Both work for 24 hours                                        | Both work for up to 7 days | One at a time      |
| Runs                   | In the app, on its own database                   | As a service, or as a server | A server with its own database                                | In Stripe                  | In GitHub          |

[svix]: https://docs.svix.com
[outpost]: https://outpost.hookdeck.com/docs
[stripe]: https://docs.stripe.com/webhooks
[github]: https://docs.github.com/en/webhooks

An app that sends hundreds of events a second, or that needs a page for its customers without building one, is better
off with Svix or Outpost.

## Left out

**Left out, since the app can do it, or shouldn't:**

- Emails about a broken endpoint. The app has the event.
- Limits on calls. The app has them for all its calls.
- Reading the log without being able to manage. The app's own code can show it to anyone.
- Order. It would make every event wait for the slowest one before it.

**Later, when someone needs it:**

- Sending everything that `failed` again with one call. A receiver that was down doesn't need it, since its events wait.
- Filtering the log by event type. With 100,000 deliveries, looking for a rare one read all of them.
- Extra headers for each endpoint, such as a receiver's own `Authorization`.
- Signing with a public and a private key, which Standard Webhooks also describes. Receivers then have no secret to
  keep.
- An early warning, before an endpoint is paused. `failingSince` is on each endpoint, so a page can show it now.
- Endpoints of one person instead of an organization.
- Asking a receiver to confirm that it wants webhooks.
- Other queues, and a queue that does the sending.

## Decided

Small choices, made in this draft:

- **An endpoint that broke is `paused` when one event has used up its tries**, not after a number of its own. So the
  waits are the only thing to set.
- **A test and "Send again" wait for the answer** and return it, so a page can show it without asking again.
- **Dates and times** are named as in scheduling: `startTime`, `nextAttemptTime`, `createdAt`.
- **An event is stored once** for all its endpoints, and each attempt keeps only what came back.
- **10 endpoints for each organization**, unless `maxPerOrg` says otherwise. Two people who add one at the same moment
  can end up with 11, which harms nothing.
- **An endpoint holds up to 5 secrets at a time**, when someone replaces it again and again within a day.

Open, for the user:

- Whether `encryptionKey` is required.
- Whether queues are part of the first version.

## Build order

Each part can be merged by itself:

1. **Core, and the features' events.** `getOrgId`, `isRestricted`, `onAny`, `deliver` and `waitUntil`, with one line for
   each event of the [features](#which-events). Nothing changes for apps.
2. **Endpoints that get events.** The tables, the calls for endpoints and secrets, sending from Node and Workers with
   every check of an address, `verifyWebhook`, retries, pausing and removing.
3. **The log.** Reading deliveries and attempts, "Send a test", "Send again" and cleaning up.
4. **The browser.** The client, the hooks, and a settings page in the example app.
5. **Queues.** `QueueAdapter` in core and `@better-apps/queue-cloudflare`.

## What was tested

A prototype of all of this, except queues, ran in a copy of the repository and was thrown away.

- **Sending, signing, retries, pausing and the log** ran against real servers on SQLite. An endpoint that kept failing
  was tried after 1, 5, 60, 180, 480, 1,440 and 2,160 minutes, then paused, and everything that waited arrived when it
  was turned on.
- **Addresses.** 20 private addresses in every notation were refused, and so were 12 kinds of address that can't be an
  endpoint. A hostname whose answer changed between two lookups was looked up once, and never connected to. A
  certificate for another hostname was refused. A redirect wasn't followed, and an answer that never ended was cut off.
- **Fairness**, with a clock that runs faster. Of 75 endpoints, 20 never answered, 5 took 10 seconds, 5 refused a third
  of what they got and 5 were down for 20 minutes. The 40 healthy ones got everything within 0.3 seconds. With first
  tries left to the runs, they got it within a minute. With 300 endpoints that all died at once, healthy ones waited 3
  minutes at most.
- **Crashes.** One try in ten was cut off halfway. All 1,600 events arrived, 99 in 100 within 2 minutes.
- **Big tables.** With 300,000 events, every query of a page or a run took under 10 ms on SQLite.
  [Tables](tables.md#what-was-tested) has them.
- **D1**, on Cloudflare's own runtime: 8 statements for an event with one endpoint and 26 for one with ten.
- **Workers can see their own compatibility flags**, so refusing to send without the flag works.
- **Types**: the examples on these pages compile against comments, domains and an app's own events, and
  [10 mistakes](hooks.md#mistakes-the-compiler-catches) don't.

**Not tested:** PostgreSQL and MySQL, which need Docker, and sending from Cloudflare's network. The build tests both.

It changed the design in five places: finding an event's endpoints first read every endpoint's events, a removed
endpoint with 100,000 deliveries stopped all other writes for a second, a run that sends 6 at a time was too few on
Node, first tries took twice as many queries as they need, and core only made its events table for features that listen
by name.
