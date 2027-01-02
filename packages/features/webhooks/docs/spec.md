# Webhooks spec

`@better-apps/webhooks` tells other systems when something happens in an app. When a booking is confirmed or an invoice
is approved, it sends a signed request to every address that asked for it, tries again when one doesn't answer, and
keeps a log of what was sent and what came back. A customer who prefers a queue can have the events put in their own
queue instead.

It also takes in what other systems send: it checks who sent it, saves it, and runs the app's code until that works.

**Status (2026-12-28):** approved, and every part of the [build order](#build-order) is built. The
[README](../README.md) has how to use it. It has sent to a [real Cloudflare queue](queues.md#what-was-tested) from a
computer, and nothing from Cloudflare's network yet. Five reviewers and a judge went through the sending half, and
somebody new read it after that. Three others went through receiving, for security, for the tables and for how it is to
use. The one for security then tried to break the fixes, and broke some. What they found is fixed here. The app's own
data on a destination, its own events, and the addresses and types of what comes in were added after that. They have
tests, and no review of their own.

| Page                      | Has                                                                   |
| ------------------------- | --------------------------------------------------------------------- |
| This one                  | What the feature does, its rules, security, load and the build order  |
| [Receiving](receiving.md) | Webhooks that come in: from the app's own services and its customers' |
| [Tables](tables.md)       | The diagram, each index and what a delete does                        |
| [API](api.md)             | Every call, what it takes and what comes back                         |
| [Hooks](hooks.md)         | The React hooks, examples and where the types come from               |
| [Options](options.md)     | Everything an app can set                                             |
| [Queues](queues.md)       | A customer's own queue, and what a new kind of queue needs            |
| [Receivers](receivers.md) | What the other side has to do, which an app can show to its customers |
| [Events](events.md)       | What was looked at in the other features' events and stays as it is   |

## In brief

- **A destination is where events go: an address, or a queue.** An organization adds its own, such as its order system,
  and chooses the events. The app can have destinations too, which hear from every organization.
- **It already knows the events.** Each feature says which of its events can leave the app, so `booking.confirmed` and
  `comment.created` can be chosen as soon as scheduling and comments are on. An app's own events join in the same way.
- **A receiver can be down for days.** Every event is saved before it's sent, and what's meant for a receiver waits
  until it's back.
- **A slow or broken receiver only holds up itself.**
- **Every request is signed**, the way [Standard Webhooks](https://www.standardwebhooks.com) describes, so a receiver
  can check it with one function, in any language.
- **What comes in is checked, saved and answered**, and only then handled. The app's own services and its customers'
  systems can both send, and none of it is lost when the app's code fails.

**Webhooks decides** who gets an event, when to try again, when to stop, and what counts as delivered. **The app
decides** who may manage destinations, which events can be chosen, what's in them, whom to tell when one breaks, and
what to do with what comes in.

| Word              | Means                                                                                     |
| ----------------- | ----------------------------------------------------------------------------------------- |
| **Event**         | Something that happened, such as `booking.confirmed`, with its data                       |
| **Destination**   | Where events go: an address or a queue, with the events it chose                          |
| **Receiver**      | The system at the other end                                                               |
| **Delivery**      | One event on its way to one destination: `pending`, `delivered` or `failed`               |
| **Attempt**       | One try of a delivery, with what came back and how long it took                           |
| **Secret**        | What the app signs an address's requests with. The receiver has it too, and nobody else   |
| **Scheduled job** | The app's own job that calls `app.deliverEvents()` every minute. It makes the later tries |
| **Source**        | A service or a kind of system that sends webhooks to the app, such as Stripe              |
| **Connection**    | A customer's own system that sends to the app, with an address and a secret of its own    |

## Four examples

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
2. They press "Send a test" and pick `booking.confirmed`. Their system gets a made-up booking, marked as a test. The
   page shows "200, in 84 ms".
3. A customer books. Acme's order system hears of it within a second.
4. One night the order system is down. After an hour the app emails the admin, and each booking of that night waits. The
   system is back at 08:00. The next booking gets through within a quarter of an hour, and all that waited follow it.
5. A week later one booking is missing in their system. The admin finds it in the log, sees that their system answered
   `400` with "Unknown product", fixes the product and presses "Send again".

Acme never sees an event of another organization.

### A customer uses a queue

Globex gets thousands of bookings on the day its courses open, and its system can't take them that fast. Its admin adds
a [queue of their own](queues.md) at Amazon, Azure or Cloudflare instead of an address, and lets the app write to it.
The bookings wait in that queue, and Globex reads them when it's ready. Everything else is the same: the events they
choose, the log, and what happens when something breaks.

### The app tells its own systems

The team behind the app wants every booking of every customer in their data warehouse. That's a destination too, made by
the app's own code:

```ts
const { destination, secret } = await app.api.webhooks.create({
  url: "https://ingest.warehouse.example/bookings",
  events: ["booking.confirmed", "booking.cancelled"],
  allOrgs: true
})
```

### The app listens to Stripe

Stripe tells the app that an invoice is paid. The app gives webhooks the secret and the code to run, and Stripe the
address. When that code fails, it runs again until it works, and somebody can see which ones wait. A customer can also
connect a system of their own, such as their shop. [Receiving](receiving.md) has both.

## Setting it up

Webhooks needs two things from the app:

- **A scheduled job every minute** that calls `app.deliverEvents()`. It makes the later tries and cleans up. Without it,
  nothing is tried again, and a destination that refuses everything for 5 minutes never gets anything after that.
- **`waitUntil`**, so the first try can go out after the page has its answer. Without it, the first try is up to a
  minute late.

Without either, nothing is sent at all. On Cloudflare Workers:

```ts
export default {
  fetch: (request, env, ctx) => app.handler(request, ctx),
  scheduled: (event, env, ctx) => ctx.waitUntil(app.deliverEvents({ waitUntil: (work) => ctx.waitUntil(work) }))
}
```

With Next.js, where a second route that only the scheduler can call runs `app.deliverEvents()`:

```ts
// app/api/apps/[...path]/route.ts
import { after } from "next/server"
import { app } from "@/server/app"

const handle = (request: Request) => app.handler(request, { waitUntil: (work) => after(() => work) })

export { handle as GET, handle as POST, handle as PUT, handle as PATCH, handle as DELETE }
```

On a Node server that keeps running:

```ts
export const handle = (request: Request) => app.handler(request, { waitUntil: (work) => void work })

setInterval(() => app.deliverEvents().catch(console.error), 60_000)
```

- **Server code that calls `app.api` or `app.emit` passes `waitUntil` too**, next to its `request`. Otherwise what it
  does is sent by the next run of the job.
- **The key** is made with `openssl rand -base64 32`. `better-apps generate` adds the [tables](tables.md).
- **On Workers, add `"compatibility_flags": ["global_fetch_strictly_public"]`.** The app doesn't start without it, for
  [a reason](#where-requests-can-go), and the error says so. The flag also changes the app's other requests to its own
  domain, which then pass through Cloudflare like anyone else's.
- **An app without organizations passes `canManage`.** By default only people with the role `owner` or `admin` manage
  destinations, and such an app often has no roles.
- **For development**, `allowLocalAddresses: true` allows `http://localhost:4000`. A customer who tests on their own
  computer uses a tunnel, such as cloudflared or ngrok.

## What happens to an event

1. A feature, or the app's own code, is about to save a change with its event. Webhooks looks up whether a destination
   of that organization chose it, with one small query. When none did, nothing is saved for it.
2. Otherwise the event is saved with the change, as [core](#what-core-needs) does today. So neither happens without the
   other. A few events are [saved right after it](events.md#saved-right-after-the-change) instead.
3. After the page has its answer, webhooks saves the event once, and a delivery for each destination that chose it.
4. The first tries start right away. So a slow receiver never slows down the app.
5. What didn't arrive waits for its [next try](#when-a-receiver-doesnt-answer), which the scheduled job makes.

An event reaches a receiver **at least once**. When a server stops halfway, nobody knows whether the receiver had it, so
it's sent again, with the same `id`. A receiver that must not do something twice keeps the ids it has handled.

**Order isn't promised.** A first try that fails arrives after the events that came later. Each event says when it
happened in `timestamp`, and a receiver that needs the latest state asks the app for it.

**Silent changes aren't sent**, such as those of an import that server code marks
[`silent`](../../../core/better-apps/README.md). Otherwise moving 10,000 old bookings into the app would send 10,000
webhooks.

## Which events

What somebody did can leave the app, and so can what happened by itself, such as a deadline that passed. The features'
own timers and clean-up stay inside, and nobody can choose them.

| Feature     | Events that can be chosen                                                                                                                                                                  |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Scheduling  | `booking.requested`, `booking.confirmed`, `booking.declined`, `booking.cancelled`, `booking.updated`, `booking.rescheduled`, `booking.rescheduleRequested`                                 |
|             | `waitlist.joined`, `waitlist.offered`, `waitlist.expired`, `attendee.invited`, `attendee.answered`, `attendance.marked`                                                                    |
|             | `event.created`, `event.updated`, `event.rescheduled`, `event.cancelled`, `event.reminder`                                                                                                 |
|             | `series.created`, `series.extended`, `series.updated`, `series.rescheduled`, `series.cancelled`, `eventType.created`, `eventType.updated`                                                  |
| Approvals   | `run.started`, `run.updated`, `run.approved`, `run.rejected`, `run.cancelled`, `run.lapsing`, `run.lapsed`, `run.extended`, `run.blocked`, `run.unblocked`, `run.moved`                    |
|             | `step.opened`, `step.dueSoon`, `step.overdue`, `step.overridden`, `step.ended`, `response.recorded`, `response.retracted`, `assignment.added`, `assignment.removed`, `assignment.reminded` |
|             | `flow.created`, `flow.updated`, `flow.removed`                                                                                                                                             |
| Comments    | `thread.created`, `thread.updated`, `thread.resolved`, `thread.reopened`, `thread.anchorUpdated`, `thread.moved`, `thread.deleted`                                                         |
|             | `comment.created`, `comment.edited`, `comment.deleted`, `comment.mentioned`                                                                                                                |
| Attachments | `file.uploaded`, `file.deleted`, `attachment.added`, `attachment.removed`, `attachments.reordered`                                                                                         |
| Reactions   | `reaction.added`, `reaction.removed`                                                                                                                                                       |
| Domains     | `domain.added`, `domain.verified`, `domain.status.changed`, `domain.removed`, `domain.primary.changed`, `domain.certificate.renewalFailed`                                                 |
| Short links | `link.created`, `link.updated`, `link.removed`, `link.milestone`, `link.expired`, `link.notFound`, and `link.clicked` when the app [offers it](options.md#isoffered)                       |
| The app     | [Its own](#an-apps-own-events)                                                                                                                                                             |

- **A destination names its events, or takes all of them with `["*"]`.** All means also those of a feature that's added
  later, and never one that `isOffered` leaves out.
- **`link.clicked` can't be chosen by default.** Otherwise anybody could open a link a million times and make the app
  send a million requests.
- **A name belongs to one feature, or to the app.** When two of them send out an event with the same name, the app
  doesn't start, and the error says which. In scheduling, `event.cancelled` is about an event in a calendar.
- **A person's hours aren't in the list.** `schedule.updated` is about a person, who can be in several organizations, so
  it doesn't belong to one.
- **A host who can't make it and asks to move** sends only `booking.rescheduleRequested`, with `answer: "no"`, although
  the time is free again. So a system that wants to know about every cancelled booking chooses that one too.
- **Anchors, mentions and Collaboration have no events of their own**, so there's nothing to choose. A mention in a
  comment is `comment.mentioned`.

### Restricted events

Some records can only be seen by a few people. Nothing about those leaves the app, whatever a destination chose:

| Feature     | Restricted                                                                                                           |
| ----------- | -------------------------------------------------------------------------------------------------------------------- |
| Comments    | Everything in a thread that only some people see, such as one for staff, and the update that opens it to everyone    |
| Attachments | A file that isn't the organization's own, such as a draft, and what goes with a record or a person that's removed    |
| Reactions   | One whose people are hidden, and what goes with a record or a person that's removed                                  |
| Approvals   | In an app with `canSeeStep`: steps, responses and assignments                                                        |
|             | In the events of a run, that app's customers don't get `step`, `response`, `votes` and `blockedBy`                   |
|             | In a closed vote: the reminders that name who hasn't voted                                                           |
| Short links | Every link that lets people see a record, also one that's off or asks them to sign in, and every link for one person |
| The app     | What the app says is, for its events and for its own records                                                         |

- **An event about a restricted record is restricted too**, in every feature: a comment on such a record, a file on it,
  a reaction to it, its approval or a link to it. The same goes for what's on a staff thread. So an app says it once for
  a record, and doesn't have to know who listens.
- **Scheduling and domains restrict nothing.** Every destination that chose `booking.confirmed` gets the names and
  addresses in the booking.
- **`link.granted` can't be chosen**, since it says who was let in.
- **Nobody can turn this off.** An app that does want its own system to know about staff threads listens to the event in
  its own code.
- **Everything else goes to every destination of the organization that chose it**, also when some of its people can't
  see that record. The app's [`canReceive`](options.md#canreceive) can leave out more, such as an invoice about
  salaries.
- **When a thread changes to one for staff, nothing says so.** What was sent before that stays with the customer.
- **Some fields never leave**, and `canReceive` and `transform` don't get them either: the old text of a comment that
  was edited or deleted, and which organization a thread or an approval came from. Somebody who pastes a password in a
  comment and deletes it shouldn't send it out by doing so.

### An app's own events

An app that wants to send `invoice.paid` declares it, and says whose it is:

```ts
export const app = createBetterApps({
  database,
  identity,
  features: [webhooks({ encryptionKey: env.WEBHOOKS_KEY })],
  events: {
    "invoice.paid": defineEvent<{ invoice: Invoice; cardFingerprint: string }>({
      getOrgId: ({ invoice }) => invoice.orgId,
      getSubjects: ({ invoice }) => [{ subjectType: "invoice", subjectId: invoice.id }],
      isRestricted: ({ invoice }) => invoice.isConfidential,
      omit: ["cardFingerprint"]
    })
  }
})
```

Then it [sends the event](../../../core/better-apps/docs/app-events.md) together with its own write:

```ts
const markAsPaid = db.update(invoices).set({ status: "paid" }).where(isSent)

await app.emit("invoice.paid", { invoice, cardFingerprint }, { batch: [markAsPaid], request, waitUntil })
```

**`getOrgId` is what lets an event leave.** Once it's there, customers can choose the event, and every destination with
`["*"]` gets it. An event without it stays inside. `getSubjects` says [what it's about](#what-an-event-is-about), for
the log.

### A webhook for one form

In a form builder, every form sends the same `response.created`. A customer who wants the answers to one form in their
help desk would get those to all their forms there, with names and files in them. So the app keeps the form with the
destination, and its own rule compares it with [what the event is about](#what-an-event-is-about):

```ts
webhooks({
  encryptionKey: env.WEBHOOKS_KEY,
  metadata: z.object({ formId: z.string().optional() }),
  canReceive: ({ destination: { metadata }, event: { subjects } }) =>
    metadata?.formId === undefined ||
    subjects.some(({ subjectType, subjectId }) => subjectType === "form" && subjectId === metadata.formId),
  maxPerOrg: 200
})
```

- **Every event about an answer also names its form.** One that names no form only goes to destinations without a
  `formId`, which hear from all of them.
- **The form is saved together with the destination**, so there's no moment in which it gets the others' answers.
- **The form's page shows only its own webhooks**, with `useWebhookDestinations({ metadata: { formId } })`.
- **Somebody who made the form but isn't an admin** can have webhooks too. The app's server code checks that it's their
  form, and makes the call for them.
- **When a form is removed, the app removes its destinations**: it lists them by `formId`. Until then they get nothing,
  since the form sends nothing. [`removeSubject`](#removing-things) takes what the others got about it out of their
  logs.

The same goes for a project, a shop or a location. [`metadata`](options.md#metadata) has the rules.

## What an event is about

An event can name [the records it's about](../../../core/better-apps/README.md#which-organization-an-event-is-about), so
the log can say which answer didn't arrive, and what was sent about one:

```ts
"response.created": defineEvent<ResponseEvent>({
  getOrgId: ({ orgId }) => orgId,
  getSubjects: ({ form, response }) => [
    { subjectType: "formResponse", subjectId: response.id },
    { subjectType: "form", subjectId: form.id }
  ]
})
```

| Events of                      | Name                                                                               |
| ------------------------------ | ---------------------------------------------------------------------------------- |
| Comments, reactions, approvals | The record they're on                                                              |
| Attachments                    | The file, and the record it's on                                                   |
| Scheduling                     | The booking and its event, or its series when it has many dates. Or the event type |
| Short links                    | The link, and the record it belongs to                                             |
| Domains                        | The domain                                                                         |
| The app's own                  | What the app says                                                                  |

- **A name is a type and an id**, as comments and files have for the record they're on. The app looks up what it's
  called now, so webhooks keeps no names.
- **A test names no record**, and neither does an event that a [source](receiving.md) hands on.
- **Receivers don't get the list.** They have the event's `data`.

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
  "isTest": false,
  "data": { "booking": { "id": "b_81", "name": "Sam Rivera" }, "events": [], "people": [], "fromWaitlist": false }
}
```

- **`id` is the same in every try**, and for every destination that gets the event.
- **`timestamp` is when it happened.** The `Webhook-Timestamp` is when this try was signed.
- **`author` is who did it**, or `null` when nobody did, such as when a deadline passed. A receiver that writes back to
  the app can skip what it did itself, so two systems don't keep answering each other.
- **`isTest` is `true` for a [test](#sending-a-test)**, whose data is made up.
- **`data` is what the event holds for the app's own code**, with dates as text and without the fields that never leave.
  An app that promises its customers a shape of its own makes it in [`transform`](options.md#transform), so an update of
  a feature never changes what customers get.
- **The receiver has to read this format.** Slack and Discord want one of their own and refuse this one. For those, send
  to Zapier or to your own code, and post the message from there.

A receiver in JavaScript checks a request with one line, and [Receivers](receivers.md) has the rest:

```ts
const event = await verifyWebhook(request, env.WEBHOOK_SECRET)
```

## When a receiver doesn't answer

Only an answer from 200 to 299 within 15 seconds counts as delivered. A redirect doesn't, since following one could lead
anywhere.

**One event is tried 8 times over 3 days**: right away, and then after 30 seconds, 5 minutes, 1 hour, 3 hours, 8 hours,
24 hours and 36 hours. Each wait is up to a tenth longer, picked at random, so a receiver that comes back doesn't get
everything in the same second. A receiver that sends `Retry-After` gets at least that long, up to a day, as long as the
event is kept for its other tries.

What happens then depends on what else the destination accepts:

| The destination                                                               | Means                          | So                                                                                            |
| ----------------------------------------------------------------------------- | ------------------------------ | --------------------------------------------------------------------------------------------- |
| Accepts other events                                                          | It works, but not for this one | After its last try the delivery is `failed`, and the app gets `delivery.failed`               |
| Has accepted nothing for 3 days, and refused 2 events or more that still wait | It's down                      | It's `paused`, everything waits, also what was refused, and the app gets `destination.paused` |
| Answers `410 Gone`                                                            | It's gone for good             | It's `disabled` at once, what waits becomes `failed`, and the app gets `destination.disabled` |

**One event never pauses a destination.** When Acme gets one booking a week and its system refuses this one, that says
nothing about the next. The delivery becomes `failed` after its last try, the destination stays on, and next week's
booking is sent right away.

**A receiver that's down is asked less often.** After 5 minutes in which it accepted nothing, new events no longer get a
first try of their own. One event at a time is tried instead, first every minute and later every 10 minutes. As soon as
one arrives, everything that waits is sent. So a dead receiver with 10,000 events costs a few hundred requests and not
80,000.

- **Each of these is one of that event's 8 tries, and none is made before it's due.** The event that became due last
  goes first, so one that's always refused can't hold up the others.
- **A receiver that comes back gets everything soon after its next event**, within a quarter of an hour, or later when a
  lot waits. When nothing new happens, it takes until the next try of an event that waits, which can be hours.
- **"Send a test" that works does it at once.** So whoever fixed their receiver doesn't have to wait.

### On, paused or off

| Status     | Sends | New events   | What waits       | Set by                                                                                    |
| ---------- | ----- | ------------ | ---------------- | ----------------------------------------------------------------------------------------- |
| `enabled`  | Yes   | Are sent     | Is sent          | A manager                                                                                 |
| `paused`   | No    | Wait         | Keeps waiting    | A manager, or webhooks when it has been [down](#when-a-receiver-doesnt-answer) for 3 days |
| `disabled` | No    | Are left out | Becomes `failed` | A manager, or webhooks after a `410`                                                      |

- **`statusReason` says why**: `failing` or `gone` when webhooks did it, and `null` when a person did.
- **Turning a paused destination on again starts afresh.** What waits is sent right away, with all 8 tries ahead of it.
  When the receiver is still down, the app hears so again after an hour, and it's paused again after 3 days. Where the
  platform has no `waitUntil`, the scheduled job sends it, within a minute.
- **Changing the address or queue starts afresh too.** What waits goes to the new one, right away or once a paused
  destination is turned on.
- **Choosing fewer events** is about new ones, and so is changing the `metadata`. What already waits is still sent.
- **A paused destination keeps what waits for as long as [the log](#the-log) does**, which is 30 days. After that it's
  gone, and no event says so, since the app has heard twice by then that the destination needs somebody.

### Telling the owner

Webhooks sends no emails. The app listens, and tells whoever added the destination in its own way:

```ts
export const app = createBetterApps({
  database,
  identity,
  features: [webhooks({ encryptionKey: env.WEBHOOKS_KEY })],
  on: {
    webhooks: {
      "destination.failing": async ({ data: { destination } }) => {
        if (destination.createdBy) {
          await emailUser(destination.createdBy, notAnswering(destination))
        }
      }
    }
  }
})
```

**`destination.failing` comes once, after an hour in which nothing was accepted.** That's early enough to fix it before
anything is paused. When the receiver answers again and breaks again, it comes again.

## The log

Every delivery is in the log for 30 days, with the data that was sent. Every attempt has when it was, how long it took,
and the status and the first 1 KB of what came back, or why nothing did.

- **Each entry says what it's about**, with the [records](#what-an-event-is-about) that its event names, whether it's a
  test, and how often it was tried.
- **What was sent about one record** has a list of its own, over all destinations of the organization: "Did the job
  board get this answer?" The log of one destination takes a record too: "What does the job board miss of this form?"
- **Each destination says how many events wait and how many failed**, and when the next try is. Tests don't count. So a
  page reads a log only when there's something to show.
- **"Send again" sends one delivery now**, whatever its status, and shows the result. It doesn't use up a try. When it
  works, the delivery is `delivered`.
- **"Send a test" sends one made-up event**, as [below](#sending-a-test). It's tried once.
- **Both work whatever the destination's status is**, so someone can check their receiver before turning it on. When it
  arrives, a receiver that was down counts as back, and what waits is sent. A paused destination stays paused until
  somebody turns it on.
- **When either is refused, only the log shows it.** A `410` doesn't turn the destination off then, and a delivery that
  was `delivered` stays so.
- **When "Send again" arrives while another try is still waiting for its answer**, that answer changes nothing any more.
  So nobody hears that an event failed that did arrive.
- **Whoever can manage a destination can read its log.** There's no separate right to read it, since the log shows no
  more than what the destination gets.
- **`retentionDays` sets how long it's kept.** An event goes with its deliveries and attempts, also when it's still
  waiting for a paused destination.

### Sending a test

A test shows whether a receiver answers, and whether it understands what it gets. So a customer picks an event, and gets
one that looks like the real thing:

```json
{
  "id": "0b8f6d0e-3c1a-4a57-8d0e-6a1c5b7f2e90",
  "type": "booking.confirmed",
  "timestamp": "2026-12-29T11:00:00.000Z",
  "orgId": "acme",
  "author": { "type": "user", "userId": "u_alex" },
  "isTest": true,
  "data": {
    "booking": { "id": "booking_example", "name": "Sam Rivera" },
    "events": [],
    "people": [],
    "fromWaitlist": false
  }
}
```

- **Each event that can leave the app has one example**, written next to the event in the feature. Its type checks it,
  so an example can't fall behind when the event changes.
- **It goes the same way as a real one**: without the fields that never leave, through `transform`, signed, and into the
  log.
- **`isTest` is `true`, in the signed part**, so a receiver can check the event and not send a made-up order. Real
  events have `false`.
- **Without a choice it's `webhook.test`**, with empty data. That's enough to see whether the address works.
- **The examples are documentation too.** A page can show what an event looks like before anybody chooses it, with
  [`getEventType`](api.md#the-calls).

## Queues

A destination can be a queue of the customer's instead of an address. The app says which kinds its customers can choose:

```ts
import { amazonSqs } from "@better-apps/queue-aws"
import { azureServiceBus } from "@better-apps/queue-azure"
import { cloudflareQueues } from "@better-apps/queue-cloudflare"

webhooks({
  encryptionKey: env.WEBHOOKS_KEY,
  queues: [amazonSqs({ accountId, credentials, templateUrl }), azureServiceBus(), cloudflareQueues()]
})
```

- **A queue gets the same JSON as an address**, without a signature, since only someone the customer trusts can write to
  their queue.
- **Retries, the log, pausing and tests are the same.** "Delivered" means it's in the queue. What the customer's own
  code does with it is theirs to watch.
- **At Amazon the customer makes a role** that can only send to that queue, so they give the app no key. The app tries
  it before saving, and refuses one that others could use too.
- **At Azure the customer gives the app a connection string** that can only send to that queue, and at Cloudflare a
  token. Both are stored encrypted and never shown again.

[Queues](queues.md) has what a customer fills in, what that lets the app do, and the way without a token.

What comes in can go to a queue as well: to [one of the app's own](receiving.md#to-a-queue) with one line, or to a
customer's as an event they choose.

## Security

### Who can do what

- **`canManage` decides who adds, changes and removes destinations, reads the log and sends again**, for their own
  organization. Without it, that's people with the role `owner` or `admin`, as in [domains](../../domains/README.md).
- **Someone who asks for a destination they can't manage gets a 404**, as if it weren't there. That goes for one of
  another organization, and for a member without the right.
- **Destinations for all organizations are only for the app's own server code.** Browsers can't make, list or read one.
- **`canManageSources` decides who reads what came in for the app's own services and for every customer's connection**,
  and handles it again. Without it, that's only server code.
- **In an app without organizations, a destination gets everybody's events.** So only the people who run that app should
  manage them.

### Secrets

- An address gets its own secret of 32 random bytes, which starts with `whsec_`. It's shown once, when it's made.
- It's stored encrypted, with AES-GCM and the app's `encryptionKey`. A copy of the database alone doesn't let anyone
  sign a webhook. Each is tied to its destination, so one that's copied to another row can't be read. A queue's token is
  stored the same way.
- **Rotating a secret takes no downtime.** The new one is shown once, and for 24 hours every request is signed with
  both.
- **When a secret has leaked, `keepPreviousHours: 0` ends all earlier ones at once.** Remove the old one from the
  receiver too, since that's what stops someone who has it.
- **Rotating the `encryptionKey`** takes nothing from customers. The app passes a list, the new one first, and the
  scheduled job [stores everything again](options.md#encryptionkey) with the new one.
- **A secret that can't be read doesn't use up a try.** When someone removes a key too early, everything waits,
  `onError` hears why, and all of it goes out once the key is back.

### Where requests can go

Someone who adds a destination makes the app's server send a request to an address they choose. Without limits, they
could reach what only the server can, such as the cloud's metadata address, and read the answer in the log.

- **Only `https://`, a full hostname, and no user name or password.** An IP address, `localhost`, or a name that only
  means something inside a network, such as `db.internal`, is refused when it's entered. The sender refuses it again.
- **On Node, every address is checked right before connecting.** The sender looks the hostname up itself, refuses when
  any answer is private, and connects to the answer it checked. A hostname that points somewhere else a second later
  changes nothing.
- **On Cloudflare Workers, Cloudflare refuses private addresses.** One gap is left: a request to a hostname in the app's
  own zone skips Cloudflare's own checks, such as Access. The compatibility flag `global_fetch_strictly_public` closes
  it, so the app doesn't start without that flag.
- **Redirects are never followed.** Only the first 1 KB of an answer is read, or 64 KB from a queue's service, and the
  time limit covers all of it.
- **A queue has a fixed host**, such as `api.cloudflare.com` or `sqs.eu-west-1.amazonaws.com`. Of Amazon's queue URL,
  only the region ends up in the host, and of Azure's connection string only the namespace's name.

### What an event gives away

- A destination only gets events of its own organization, and never a [restricted](#restricted-events) one.
- **An address can hold a secret of its own, as Zapier's do.** So only managers see it. It's in the data of webhooks'
  own events, and an app that writes those to its error reports writes the address there too.
- **A queue's token is in no answer, no event, no log and no error.**

### What comes in

[Receiving](receiving.md#what-happens-to-a-request) has the steps. What keeps it safe:

- **Nothing is saved or handled before its signature is checked**, over the bytes as they came, in constant time. An
  empty secret never counts: the app doesn't start with one, and a connection without one refuses everything.
- **Something recorded can't be sent again later**, when the sender signs the time. Stripe and Standard Webhooks do.
  Whatever they sign, the same id isn't handled twice.
- **A connection's organization comes from its address and its secret**, never from the payload. One customer's ids
  can't get in the way of another's either.
- **Its secret is encrypted like the others**, and no answer has it again.
- **Whoever isn't signed gets little done.** Reading stops at 1 MB, the body is hashed once for each secret however many
  signatures there are, nothing is saved, and a connection notes a refusal once a minute at most.
- **One customer can't stop the others.** There are [limits](receiving.md#limits) on what a connection sends in an hour,
  and on how much of the app's time one customer's events take, with all their connections together.
- **What a customer sends can't pose as the app's own.** The app doesn't start when a source hands on an event under the
  name of a feature's or of the app's. A source that becomes the app's own no longer takes what customers send.
- **A destination can't be the address of one of the app's connections**, so events don't go round in circles that way.
  Through somebody else's system [they still can](receiving.md#what-isnt-covered).
- **The app's own log is for the app's own people.** Nobody reads it until the app says who, with `canManageSources`,
  since it has every customer's payments.
- **An error from the app's code stays inside.** A customer reads only what the app wrote for them. An error that
  webhooks reports never has what was sent in it.

### What isn't covered

- **What comes in has [limits of its own](receiving.md#what-isnt-covered)**, such as senders that don't sign the id.
- **An app limits how often people can press "Send a test" and "Send again"**, as with other calls that make requests.
  Otherwise someone can use the app to bother an address that isn't theirs.
- **Nobody checks that an address belongs to whoever enters it.** A receiver that doesn't know the secret ignores what
  it gets, and one that refuses everything is asked less and less.
- **A public system that lets the app's own IP address in can be reached**, such as an admin tool behind a firewall. The
  log would show the start of its answer. An app that has one sends from another address.
- **Some companies only let in addresses they know.** Webhooks sends from wherever the app runs, and on Workers that's
  never one fixed address. An app whose customers ask for one passes a [`send`](options.md#send) that goes through a
  proxy. Such a customer can also use a queue.

## Webhooks' own events

| Event                  | When                                                                            | Carries                   |
| ---------------------- | ------------------------------------------------------------------------------- | ------------------------- |
| `destination.created`  | Someone added one                                                               | `destination`             |
| `destination.updated`  | Someone changed its address or queue, events, description, `metadata` or status | `destination`, `changed`  |
| `destination.removed`  | Someone removed it                                                              | `destination`             |
| `destination.failing`  | It has accepted nothing for an hour. Once, until it accepts something           | `destination`             |
| `destination.paused`   | Webhooks paused it, after 3 days                                                | `destination`             |
| `destination.disabled` | It answered `410`                                                               | `destination`             |
| `secret.rotated`       | Someone made a new secret                                                       | `destination`, `secretId` |
| `secret.removed`       | Someone removed an old secret before its time                                   | `destination`, `secretId` |
| `delivery.failed`      | One event ran out of tries, or was too big for a queue                          | `destination`, `delivery` |
| `connection.created`   | Someone connected a system                                                      | `connection`              |
| `connection.updated`   | Someone changed its description, or added or removed a secret                   | `connection`, `changed`   |
| `connection.removed`   | Someone removed it                                                              | `connection`              |
| `connection.limited`   | It sent more in an hour than it may. Once, until it stops doing so              | `connection`              |
| `receivedEvent.failed` | The app's code didn't work for 3 days, or refused it                            | `receivedEvent`           |

`changed` has the names of the fields. No event holds a secret or a token. `receivedEvent.failed` doesn't have the
payload, since it can be 1 MB of a customer's payments. `getReceivedEvent` has it.

**Webhooks never sends its own events, so they can't loop.** They don't say which organization they're about, so they
stay inside the app and no destination can choose them. A `delivery.failed` that's sent to a destination that fails
would otherwise make the next one.

## Removing things

- **A destination** is gone from every page at once, with its secrets or token, and gets nothing more. Its log goes with
  it, a part at a time when it's long.
- **A connection** is gone at once too, with its secrets. Its address answers 404 from then on, and what still waits
  isn't handled. Its log goes a part at a time.
- **A record of the app's**, such as an answer that somebody deletes: the app calls
  `removeSubject({ subjectType, subjectId })` until it says `done`. The events that name it go from every log, with what
  was sent and what came back. For a form, that's also everything about its answers, when those name their form.
  - **What still waits goes too, and is never sent.** Otherwise somebody's answer could reach another company days after
    it was deleted. So the app makes this call before anything that can fail, such as removing files.
  - **Core can hand over an event once more**, when another of its handlers failed. So an erased event leaves a row with
    only its id and times, and webhooks sees that it had that one. The row goes with the rest of the log.
  - **An event that webhooks didn't have yet is still sent**, since nothing says that it's about a deleted record. That
    takes a change that was saved just before, and that core couldn't hand over in the meantime.
  - **The other systems still hear that it's gone.** The app makes this call while it handles its own event for that, as
    below. Its handlers run before webhooks saves an event, so this one is saved after the others are gone. The app can
    get its event more than once too, so it passes that one's id as `exceptEventId`. Without it, the second time erases
    this event as well, and a system that was down never hears of it.
  - **That last event stays in the log**, so it should only have ids. The same goes for what a feature says when the app
    removes a record there, such as `thread.deleted`.
- **An organization**: the app calls `removeOrganization({ orgId })` until it says `done`. Its destinations, connections
  and their logs go, and so do its events in the logs of destinations for all organizations, and what the app's own
  sources got for it. The same goes for its events here, with the same `exceptEventId`.
- **A person**: `removeUser({ userId })` takes their id off the destinations and connections they added. Those stay,
  since they belong to the organization. Events that name the person go after `retentionDays`, and one that waits for a
  paused destination can still be sent until then. A customer's own copy is out of the app's reach. An app that has to
  tell them sends an [event of its own](#an-apps-own-events), such as `person.removed`, since only the app knows that
  somebody is removed everywhere.

Deleting an answer everywhere, in the app's own handler:

```ts
on: {
  app: {
    "response.deleted": async ({ id, data: { responseId } }) => {
      const answer = { subjectType: "formResponse", subjectId: responseId, exceptEventId: id }
      while (!(await app.api.webhooks.removeSubject(answer)).done);
    }
  }
}
```

## Load and failure

- **An event nobody chose** costs one small query with the change, and nothing is saved.
- **Many destinations for one event.** The event is saved once, with one small row for each destination.
- **Many events at once**, such as an import of 500 bookings. One process has at most 6 first tries open on Workers and
  50 elsewhere, and at most half of those for one destination. The scheduled job sends the rest.
- **Many events for one destination.** While it answers, each event gets its own first try as it happens, so they don't
  wait for each other. When many wait, such as after a pause, the job sends 3 at a time for up to 5 seconds, then turns
  to the next destination, and comes back.
- **Many dead destinations.** At most half of what the job sends at the same time goes to destinations that are failing.
  So the others always have room.
- **Two jobs at once**, or a job and a first try, don't send the same thing: each delivery is taken by one of them, for
  a minute. When that one stops halfway, the next takes it over.
- **A job starts nothing new after 30 seconds**, so jobs don't pile up, or on D1 once it made half of the queries that
  one request can. What's left is for the next one.
- **Something goes wrong in one destination's turn**, such as somebody removing it meanwhile. That goes to `onError`,
  and the job goes on with the others.
- **Many webhooks at once from one sender.** Each costs one write before its answer and one after it, and the app's own
  code. At most 50 of those run at once in one process, and 10 of them for one customer. The rest are answered too, and
  wait for the job.
- **The app's code fails for what comes in.** The job makes the later tries, 5 at a time for each source, so one source
  never holds up another. One customer gets at most 2 of those 5, so they don't hold up another customer.

| Platform           | Limit                                                | So                                                                                                                                                         |
| ------------------ | ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Workers            | 6 connections that wait for an answer                | 6 requests at a time. Elsewhere it's 50, and `maxConcurrentSends` changes both                                                                             |
| Workers            | About 30 seconds of work after a page has its answer | A first try takes 15 at most. One that's cut off is made again by the job                                                                                  |
| Workers, free plan | 50 requests to other servers in one call             | When the platform refuses one more, sending stops there, and nothing counts as a failed try                                                                |
| D1                 | One thing at a time, 100 values in a statement       | No write is long. An event with 1 destination takes 14 statements, and one with 10 takes 41, core's own included                                           |
| D1                 | 1,000 queries in one request, 10,000 on a paid plan  | A run of the job sends about 100, and the next run goes on. With [`limits`](../../../adapters/database-drizzle/README.md#usage) at 10,000 it's about 1,000 |
| D1                 | 10 GB                                                | 1 million events of 1 KB take 2.2 to 3.4 GB. So 100,000 a day, kept for 30 days, nearly fill it                                                            |
| PostgreSQL, MySQL  | Changes to the same row wait for each other          | A busy address's row is written to about twice a minute and a busy queue's a few times a second, not for every event                                       |
| D1                 | 2 MB in a row                                        | A webhook that comes in is 1 MB at most, unless `maxBodySize` says otherwise                                                                               |
| All                | 2,000 old events are cleaned up in one run           | That's 2.9 million a day, and as many that came in                                                                                                         |

An app that comes near D1's limit keeps a shorter log with `retentionDays`.

## With the other features

- **The features need nothing from the app.** They say which events can leave, and webhooks finds them.
- **Email isn't part of this.** Webhooks tells the app that a destination is failing, and the app sends the email.
  Neither feature needs the other.
- **An app without webhooks pays nothing for it.** Events that nobody listens for aren't saved, as today.

## What core needs

Each of these is for any feature and not only for this one. They're built, and core's own
[documentation](../../../core/better-apps/README.md#hearing-every-event) says how to use them:

1. **An event says which organization it's about**, whether it's restricted, and which fields stay inside. That goes for
   the events of features and for the app's own. An event that doesn't say stays inside the app. An empty text counts as
   `null`, since that's how some features keep "no organization".

   ```ts
   const events = {
     "comment.deleted": defineEvent<CommentEventData & { previousText: string; previousBody: unknown }>({
       getOrgId: ({ orgId }) => orgId,
       isRestricted: ({ thread }) => thread.visibility !== "default",
       omit: ["previousText", "previousBody"]
     }),
     "reaction.added": defineEvent<ReactionEventData>({
       getOrgId: ({ orgId }) => orgId,
       isRestricted: (record, { subjects }) => subjects.isRestricted(record)
     })
   }
   ```

   A reaction knows which comment it's on, and not who can see that comment. So a type of record can say it too: a
   subject definition gets an optional `isRestricted`, next to `canView`. Comments declares it for its threads, and an
   app can for its invoices. A record that's gone counts as restricted.

   `omit` can follow a feature's own options. Approvals leaves out a run's `step`, `response` and `votes` in an app with
   `canSeeStep`.

2. **`onAny` on a feature hears every event that says whose it is**, whatever feature it's from, and the app's own.
   `wants` is asked once for each write, before it, with the events of that write. Those that nobody wants aren't saved.

   ```ts
   type OnAny<Events> = {
     wants: (events: OrgEvent[], context: { db: DatabaseAdapter }) => Promise<boolean[]>
     handle: (event: OrgEvent & { isRestricted: boolean }, context: EventContext<Events>) => Promise<void>
   }
   ```

   `Events` are the feature's own, so `emit` in `handle` is typed as in its other handlers.

   `app.emit` asks it too. When the app passes its own transaction as `tx`, `wants` reads inside that transaction, so it
   never waits for it. With `batch`, the app's writes are saved also when nobody wants the event.

   An action gets the list of these events as `context.eventTypes`, with the app's own under `app`. Without `onAny` in
   any feature, nothing changes.

3. **`scheduled` on a feature is its own work in each `app.deliverEvents()`**, after the events. So an app needs one
   scheduled job for all its features. A feature does one part at a time and returns `{ hasMore: true }` when there's
   more to do now. Core then has the events of that part handled, and calls it again in the same run, until
   `context.until`. So the 100,000 events of a long job don't pile up in front of everybody else's. It also runs when
   nobody listens to events.

   An app that calls `app.deliverEvents()` right after a transaction of its own only wants its events to go out. It
   passes `scheduled: false`. Otherwise somebody's page could wait 30 seconds for retries to other receivers, and a busy
   app would start a job with every transaction.

4. **`context.waitUntil` in an event handler and in an action**, so work that takes long doesn't hold up an answer or
   the other handlers. When that work fails, core gives the error to `onError`. Without that, it would stop a Node
   server.

5. **Every handler of an event runs, also after one that fails.** Otherwise the first that throws would keep the event
   from the ones after it, and an app whose own handler fails to send an email would send no webhooks either. The event
   is still kept and handed over again, so a handler skips the ids it has handled, as core's documentation already asks.

6. **An event can have an `example`**, of the type of its data. `context.eventTypes` has it, without the fields that
   stay inside. The features give one to each event that can leave. An app's own events can do without, and then there's
   no test of them.

   ```ts
   const domainEvents = {
     "domain.removed": defineEvent<{ domain: Domain; orgId: string | null }>({
       getOrgId: ({ orgId }) => orgId,
       example: { domain: exampleDomain, orgId: "org_example" }
     })
   }
   ```

7. **A route and a call can share an address when each has its own method.** Then a sender posts to the list where a
   page reads what came in. Two with the same method are refused, and a 405 names the methods of both.

With these, each feature says of its [events](#which-events) which organization they're about, which are
[restricted](#restricted-events) and what never leaves, with an [example](#sending-a-test) of each.

**A queue isn't used to do the sending.** Core's own table and a job every minute are enough for that, and they work on
every platform.

8. **An event names the records it's about**, with `getSubjects`, and `onAny` gets them as `subjects`. The handlers that
   name an event run before `onAny` gets it, so an app can [erase what was sent](#removing-things) about a record and
   still say that it's gone.

## Compared with others

| What                   | Here                                              | [Svix][svix]                                | [Hookdeck Outpost][outpost]                                        | [Shopify][shopify]                          | [Stripe][stripe]                     |
| ---------------------- | ------------------------------------------------- | ------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------- | ------------------------------------ |
| Where events go        | `destination`                                     | `endpoint`                                  | `destination`                                                      | `subscription` with one `uri`               | `event destination`                  |
| Queues                 | Amazon SQS, Azure Service Bus, Cloudflare Queues  | SQS, SNS, RabbitMQ and more, not Cloudflare | Cloudflare Queues, SQS, Azure Service Bus, Pub/Sub, Kafka and more | Google Pub/Sub, Amazon EventBridge          | Amazon EventBridge, Azure Event Grid |
| Tries                  | 8 over 3 days                                     | 8 over 28 hours                             | Set by whoever runs it                                             | 8 over 4 hours                              | Up to 3 days                         |
| A receiver that's down | Warned after an hour, paused after 3 days         | Disabled after 5 days of several failures   | Disabled after a number of failures, if whoever runs it likes      | The subscription is deleted                 | Retries end after 3 days             |
| Off, and on again      | `paused` keeps events, `disabled` leaves them out | Send again from a time on                   | Send again by hand                                                 | Subscribe again, and ask for what's missing | Send again by hand                   |
| Signature              | Standard Webhooks                                 | Standard Webhooks                           | Its own, or Standard Webhooks                                      | Its own                                     | Its own                              |
| A new secret           | Both work for 24 hours, up to 7 days              | Both work for 24 hours, up to 7 days        | Both work for 24 hours, or as long as it's told                    | One for the whole app                       | Both work for up to 7 days           |
| Runs                   | In the app, on its own database                   | As a service, or as a server                | A server with its own database                                     | In Shopify                                  | In Stripe                            |

[svix]: https://docs.svix.com
[outpost]: https://outpost.hookdeck.com/docs
[shopify]: https://shopify.dev/docs/apps/build/webhooks
[stripe]: https://docs.stripe.com/event-destinations
[stripe-metadata]: https://docs.stripe.com/api/webhook_endpoints/create
[outpost-metadata]: https://github.com/hookdeck/outpost/blob/main/docs/apis/openapi.yaml
[svix-channels]: https://docs.svix.com/channels

- **GitHub** doesn't try again by itself. Whoever runs the receiver sends again by hand.
- **Paused and disabled side by side** is what Hookdeck's own gateway has: one keeps events, the other ignores them.
- **For what comes in**, the comparison is on [its own page](receiving.md#compared-with-others).

**What Svix taught us.** It offers webhooks as a service, so its documentation was held next to this spec:

| Taken over                                                          | Because                                                                                                                         |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| An example of each event, and a test with it                        | A customer tries out their code before the first real event                                                                     |
| A page of all events and what they look like                        | The same examples do it                                                                                                         |
| Both secrets count for a day                                        | Changing one takes no downtime                                                                                                  |
| Sources with the check built in, for what comes in                  | Every sender signs in its own way, and that's where mistakes are made                                                           |
| [`metadata`](options.md#metadata) of the app's own on a destination | A webhook can be for one form or project. [Stripe][stripe-metadata] and [Outpost][outpost-metadata] have it too                 |
| What a sender repeats is handled again if it failed                 | A fix and "resend" at the sender work together                                                                                  |
| What was sent about one thing, and counts for each destination      | A customer asks about one answer, and not about a log. Svix has free tags for that, and here it's the app's own records         |
| Erasing what was sent                                               | Somebody's data has to go when they ask. Svix empties the line in the log, and here the line goes too, as in the other features |

| Left out                                                | Because                                                                                                                  |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| A limit for each destination, in events a second        | A receiver that's too busy says so with `Retry-After`, and one that has much waiting gets 3 at a time                    |
| Strict order for one destination                        | One event that's refused would hold up all after it                                                                      |
| An address where customers fetch events themselves      | A queue of their own does that                                                                                           |
| [Channels][svix-channels], such as one for each project | An event would have to name its channels. With `metadata` and `canReceive`, the app compares what's in the event already |
| Code that a customer writes to change what they get     | It runs strangers' code in the app. `transform` is the app's own                                                         |
| A page for customers that's ready to use                | The hooks are for a page in the app's own look, and the example app has one                                              |
| Deleting an event's data once it has arrived            | The log and "Send again" need it. `retentionDays` keeps it short, and `removeSubject` erases what's about one record     |
| Sending everything again since a time                   | Events for a receiver that was down wait, so they aren't `failed`. It's [below](#left-out) for later                     |

An app that sends hundreds of events a second, or that needs a page for its customers without building one, is better
off with Svix or Outpost.

## Left out

**Left out, since the app can do it, or shouldn't:**

- Emails about a broken destination. The app has the event.
- Limits on calls. The app has them for all its calls.
- Reading the log without being able to manage. The app's own code can show it to anyone.
- [The app's own queue](queues.md#the-apps-own-queue). One line in the app's own code writes to it.
- Order. It would make every event wait for the slowest one before it.
- A list of incoming requests that were refused. Anybody could fill it, and the sender's own page shows our answer.

- An event each time something arrives. That's as many events again as are sent, and asking for the counts every few
  seconds is one small call.
- A count of what arrived. For a busy destination that reads its whole log each time.

**Later, when someone needs it:**

- A description of each event's data for programs, such as the `webhooks` part of OpenAPI. What's generated for the
  calls could have it too, once somebody asks. Until then people have the examples, and the app's own developers have
  the types.
- Sending or handling everything that `failed` again with one call. A receiver that was down doesn't need it, since its
  events wait. For what came in, server code can go through the list.
- A connection that's switched off for a while. Its sender can do that, or it's removed.
- Filtering the log by event type. With 100,000 deliveries, looking for a rare one read all of them.
- Extra headers for each destination, such as a receiver's own `Authorization`.
- Signing with a public and a private key, which Standard Webhooks also describes. Receivers then have no secret to
  keep.
- Destinations of one person instead of an organization.
- `metadata` on a connection. Nothing comes in before the customer has its address, so the app can save what it belongs
  to in a table of its own first, and look it up in `handle`.
- Asking a receiver to confirm that it wants webhooks.

## Decided

Small choices, made while this was written:

- **A test and "Send again" wait for the answer** and return it, so a page can show it without asking again.
- **Dates and times** are named as in scheduling: `startTime`, `nextAttemptTime`, `createdAt`.
- **An event is stored once** for all its destinations, and each attempt keeps only what came back.
- **10 destinations for each organization**, unless `maxPerOrg` says otherwise. Two people who add one at the same
  moment can end up with 11, which harms nothing.
- **A destination holds up to 5 secrets at a time**, when someone rotates it again and again within a day.
- **The app's own data on a destination is one field, `metadata`**, with a schema and a filter as in scheduling. A
  destination could also be tied to a record, as comments are. But what a webhook is for isn't always a record that its
  events name, such as one location's bookings.
- **`app.deliverEvents()` does everything unless it's told not to.** The scheduled job is what every app needs, so
  that's the short call, and `scheduled: false` is for right after a transaction.
- **An address can't become a queue.** That's a new destination, so the log of one never mixes both.
- **A source is in the app's code, and a connection in its tables.** The app wrote the code that handles a source, so a
  page couldn't add one.
- **What comes in keeps trying for longer and more often than what's sent**, every hour for 3 days. It only bothers the
  app itself, and a fix should be picked up soon.
- **The payload is kept as it was read**, without what a database can't store in JSON: zero characters, and half an
  emoji.
- **A connection that sends too much is slowed down, not switched off.** It works again by itself, and nobody has to
  find out why it's off.
- **The app's own people see what came in for every connection.** It's their code that fails, and one mistake fails for
  many customers at once.

By the user, on 2026-12-26:

- **`encryptionKey` is required.** Nobody can forget it, and no secret is ever stored readable.
- **Queues are part of the first version**, with Cloudflare Queues. They're the last part to build, so sending to
  addresses doesn't wait for them.
- **The features' events get every fix that following them through the source turned up**, before customers build on
  them.
- **Receiving is part of this spec**, so sending and receiving were approved together.
- **Customers can connect systems of their own in the first version**, with calls and hooks for a settings page.
- **Tests have realistic examples**, one for each event that can leave.

By the user, on 2026-12-27:

- **Each thing that comes in has one address**, for the sender and for reading it. Handling one again changes its
  `status`.
- **The compiler checks the names of sources and events**, and knows what each kind of queue shows.
- **The spec as a whole is approved.**

By the user, on 2026-12-28:

- **The log says what each event is about**, with a list for one record, counts for each destination and a call that
  erases what was sent about a record. An app with webhooks for each form had to keep a table of its own for that.

## Build order

Each part can be merged by itself. The calls and addresses that a part adds also get their OpenAPI description in it,
for the developer docs: one sentence for each, and the [errors](api.md#errors) it can give.

1. **Core, and who each event belongs to.** The changes above, and what each [feature](#which-events) says of its
   events. This is built.
2. **The features' events.** What was wrong or missing in them is fixed, and each that can leave has an
   [example](#sending-a-test). This is built.
3. **Destinations that get events.** The tables, the calls for destinations and secrets, sending from Node and Workers
   with every check of an address, `verifyWebhook`, retries, pausing, removing and cleaning up. This is built.
4. **The log.** Reading deliveries and attempts, "Send a test" and "Send again". This is built.
5. **The browser.** The client, the hooks, and a settings page in the example app. This is built.
6. **Receiving for the app's own services.** Sources, their log, "Handle again" and handing events on, with the hooks.
   This is built.
7. **Customers' connections.** Their table, secrets, calls and hooks, and a part of the settings page. This is built.
8. **Queues.** The columns a queue needs, the calls and the hooks for it,
   [`@better-apps/queue-cloudflare`](../../../adapters/queue-cloudflare/README.md),
   [`@better-apps/queue-aws`](../../../adapters/queue-aws/README.md), and
   [`@better-apps/queue-azure`](../../../adapters/queue-azure/README.md). This is built.

9. **What each event is about.** The records in the log, the log of one record, the counts and `removeSubject`, with the
   hooks and the example app. This is built.

Receiving needs only parts 1 and 3, so it can also come before the browser part.

## What was tested

A prototype ran in a copy of the repository and was thrown away.

- **Sending, signing, retries, pausing and the log** ran against real servers on SQLite, with addresses. A receiver that
  kept refusing two events was paused after 3 days with both of them still waiting, and they arrived when it was turned
  on. One that refused a single event stayed on.
- **Staff threads.** With the real comments and reactions features, a comment in a staff thread and a reaction to it
  weren't sent, and those in an ordinary thread were. A deleted comment was sent without its text.
- **Addresses.** 20 private addresses in every notation were refused, and so were 12 kinds of address that can't be a
  destination. A hostname whose answer changed between two lookups was looked up once, and never connected to. A
  certificate for another hostname was refused. A redirect wasn't followed, and an answer that never ended was cut off.
- **Fairness**, with a clock that runs faster. Of 75 destinations, 20 never answered, 5 took 10 seconds, 5 refused a
  third of what they got and 5 were down for 20 minutes. The 40 healthy ones got everything within 0.3 seconds, and
  within a minute when the job made the first tries too. With 300 that all died at once, healthy ones waited 3 minutes
  at most. With 3 that had 2,000 events waiting each, the others got theirs within 70 seconds.
- **A night without a receiver.** With 1, 3, 5 or 30 events waiting and a new one 5 minutes after it was back, all of
  them arrived within 15 minutes. Without a new one that took 2 minutes for 30, and 2.3 hours for 1. A test that works
  sent the others within a minute.
- **One event a week, of which one is always refused.** That one became `failed` after 8 tries in 3 days, the
  destination stayed on, and the others arrived right away.
- **A webhook for one form.** Each form's answers went to its own webhook and to those of the whole organization, and an
  answer to a form without webhooks saved nothing. With 500 webhooks in one organization, an answer took 24 ms on
  SQLite. On D1 it took 15 statements, as many as with one, and read 10,000 rows.
- **Crashes.** One try in ten was cut off halfway. All 1,600 events arrived, 99 in 100 within 2 minutes.
- **Cloudflare's limit for a customer's queue**, imitated: 50 events a second arrived within 1.2 seconds, in one call a
  second. A customer who had used up their calls got everything within 6 minutes. Cloudflare refused 2 calls in that
  time, and no event used up a try.
- **Big tables.** With 300,000 events, every query of a page or the job took under 10 ms on SQLite.
  [Tables](tables.md#what-was-tested) has them.
- **D1**, on Cloudflare's own runtime: an event nobody chose costs one query, also when a call has 100 of them. One that
  a destination chose adds 3 statements before the page has its answer, and 10 after it. Core's own are in those.
- **Every call of the [API](api.md)** answered as its page says, with its status and `Location`. A queue's token was in
  no answer, and in the database only encrypted.
- **Replacing the `encryptionKey`.** With the old key gone too early, nothing was sent and no try was used up. Once it
  was back, everything went out and was stored again with the new key.
- **Receiving.** The signatures that GitHub and Standard Webhooks publish as examples are accepted. 15 kinds of request
  that weren't signed, were too old or were made up were refused, and nothing was saved. An endless body was cut off.
- **What the reviews of receiving found**, each with a test now. Two requests with 3,000 signatures each took 19 ms. A
  connection that may send 100 an hour was stopped after 101 of 400 in one second. Next to 2,000 failing events of one
  customer, all 10 of another were handled in one run. Of 500 that came in at once, all were saved, 50 were handled
  right away and the rest by the next runs. An event that stopped the server each time became `failed` after 79 tries in
  3 days.
- **Repeats and people in a hurry.** The same event 20 times at once was handled once. 10 people who pressed "Handle
  again" at once made one more try, and none while it was being handled.
- **The app's code that fails.** It was tried 6 times in the first half hour and 79 times in 3 days. A server that
  stopped halfway was taken over by one of three jobs. 20 events of a source that works were all handled in one run,
  next to 2,000 of one that fails.
- **Connections.** Two organizations with the same event id didn't get in each other's way, and neither could see or
  reach the other's. Both secrets counted for a day, and then only the new one. The database had them only encrypted.
- **Handing on.** An event of a source went once to a destination of the right organization, although `handle` failed
  after it.
- **What broke the first fixes**, each with a test now too. "Handle again" ran a customer's old event as the app's own.
  A GitHub request could be read as a form, with a payload that a stranger wrote in a comment. Three connections of one
  customer took all the places, and one unreadable secret stopped the good one. None of these works any more.
- **A long job in parts.** Core had the events of each part handled before it asked for the next.
- **Tests with an example** arrived with `isTest`, without what never leaves, and in the shape that `transform` gives.
- **Workers can see their own compatibility flags**, so refusing to start without the flag works.
- **Events from the app's own code.** An invoice and its event were saved together, and a second click sent nothing. A
  transaction that was undone left no event. The webhook went out although the app's own handler failed.
- **One address for sending and reading.** A sender's `POST` was saved, and a `GET` there still needed somebody who may
  see the log.
- **Types**: the examples on these pages compile against the features and an app's own events, and
  [these mistakes](hooks.md#mistakes-the-compiler-catches) don't.

**The prototype didn't test** PostgreSQL and MySQL, which need Docker, or pausing a queue. The feature's own tests do.
Afterwards the example app sent to a [real Cloudflare queue](queues.md#what-was-tested). Sending from Cloudflare's
network is still to be tried.
