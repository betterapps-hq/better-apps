# Webhooks API

The calls a browser can make, as a RESTful API, and two addresses that other systems send to. Pages use the
[hooks](hooks.md) or `client.webhooks`, and server code uses `app.api.webhooks`. All of them reach the same calls.

## The calls

Paths start at `/api/apps/webhooks`. Unless it says otherwise, they're for whoever
[can manage destinations](spec.md#who-can-do-what).

### What's sent

| Method and path                                         | Call                    | Does                                                                      | Answers                        |
| ------------------------------------------------------- | ----------------------- | ------------------------------------------------------------------------- | ------------------------------ |
| `GET /event-types`                                      | `listEventTypes`        | Which events a destination can choose                                     | `eventTypes`                   |
| `GET /event-types/:type`                                | `getEventType`          | One of them, with an example                                              | `eventType`                    |
| `GET /queue-types`                                      | `listQueueTypes`        | Which kinds of queue a destination can be                                 | `queueTypes`                   |
| `GET /queue-types/:type`                                | `getQueueType`          | One of them                                                               | `queueType`                    |
| `GET /destinations`                                     | `list`                  | The organization's destinations                                           | `destinations`, `cursor`       |
| `POST /destinations`                                    | `create`                | Adds one, and makes its secret                                            | 201, `destination`, `secret`   |
| `GET /destinations/:destinationId`                      | `get`                   | One of them                                                               | `destination`                  |
| `PATCH /destinations/:destinationId`                    | `update`                | Changes its address or queue, events, description, `metadata` or status   | `destination`                  |
| `DELETE /destinations/:destinationId`                   | `remove`                | Removes it, with its secrets and its log                                  | 204                            |
| `GET /destinations/:destinationId/secrets`              | `listSecrets`           | Which secrets it's signed with, without the secrets                       | `secrets`                      |
| `POST /destinations/:destinationId/secrets`             | `rotateSecret`          | Makes a new one, and lets the earlier ones run out                        | 201, `secret` with its `value` |
| `GET /destinations/:destinationId/secrets/:secretId`    | `getSecret`             | When it was made and when it runs out                                     | `secret`                       |
| `DELETE /destinations/:destinationId/secrets/:secretId` | `removeSecret`          | Stops signing with it now                                                 | 204                            |
| `GET /destinations/:destinationId/deliveries`           | `listDeliveries`        | The destination's log                                                     | `deliveries`, `cursor`         |
| `POST /destinations/:destinationId/deliveries`          | `sendTest`              | Sends a test, and waits for the answer                                    | 201, `delivery`, `attempt`     |
| `GET /deliveries?subjectType=…&subjectId=…`             | `listSubjectDeliveries` | What was sent about one record, to all of the organization's destinations | `deliveries`, `cursor`         |
| `GET /deliveries/:deliveryId`                           | `getDelivery`           | One delivery, with what's sent                                            | `delivery`                     |
| `GET /deliveries/:deliveryId/attempts`                  | `listAttempts`          | Every try of it                                                           | `attempts`, `cursor`           |
| `POST /deliveries/:deliveryId/attempts`                 | `resend`                | Tries it once more now, and waits for the answer                          | 201, `delivery`, `attempt`     |
| `GET /deliveries/:deliveryId/attempts/:attemptId`       | `getAttempt`            | One try, with what came back                                              | `attempt`                      |

### What comes in

| Method and path                                       | Call                     | Does                                                                          | Answers                        |
| ----------------------------------------------------- | ------------------------ | ----------------------------------------------------------------------------- | ------------------------------ |
| `GET /sources`                                        | `listSources`            | What the app gets webhooks from, and what customers can connect               | `sources`                      |
| `GET /sources/:source`                                | `getSource`              | One of them                                                                   | `source`                       |
| `GET /connections`                                    | `listConnections`        | The organization's connections                                                | `connections`, `cursor`        |
| `POST /connections`                                   | `createConnection`       | Adds one, with its address                                                    | 201, `connection`, `secret`    |
| `GET /connections/:connectionId`                      | `getConnection`          | One of them                                                                   | `connection`                   |
| `PATCH /connections/:connectionId`                    | `updateConnection`       | Changes its description                                                       | `connection`                   |
| `DELETE /connections/:connectionId`                   | `removeConnection`       | Removes it, with its secrets and its log                                      | 204                            |
| `GET /connections/:connectionId/secrets`              | `listConnectionSecrets`  | Which secrets count, without the secrets                                      | `secrets`                      |
| `POST /connections/:connectionId/secrets`             | `addConnectionSecret`    | Adds one, and lets the earlier ones run out                                   | 201, `secret` with its `value` |
| `GET /connections/:connectionId/secrets/:secretId`    | `getConnectionSecret`    | When it was added and when it runs out                                        | `secret`                       |
| `DELETE /connections/:connectionId/secrets/:secretId` | `removeConnectionSecret` | Stops accepting it now                                                        | 204                            |
| `GET /sources/:source/received-events`                | `listSourceEvents`       | What came in from a source, with its connections                              | `receivedEvents`, `cursor`     |
| `GET /connections/:connectionId/received-events`      | `listConnectionEvents`   | What came in from one connection                                              | `receivedEvents`, `cursor`     |
| `GET /received-events/:receivedEventId`               | `getReceivedEvent`       | One of them, with what was sent                                               | `receivedEvent`                |
| `PATCH /received-events/:receivedEventId`             | `updateReceivedEvent`    | Handles it once more now, with `status: "pending"`, and waits for how it goes | `receivedEvent`                |

- **The log of a source** is for whoever [`canManageSources`](options.md#canmanagesources) allows. They see what came in
  for every customer's connection too, since it's the app's code that handles it. The log of one connection is also for
  whoever manages that organization's destinations.
- **`listSources` shows everybody else only what they can connect.** `getSource` answers 404 for the others. For someone
  who can manage neither, both are a 403.

Two of these addresses also take what other systems send, with a `POST`. They take what
[each kind of source](receiving.md#the-kinds-of-source) signs, and nobody has to be signed in.
[Receiving](receiving.md#what-happens-to-a-request) has their answers:

| Method and path                                   | From                          |
| ------------------------------------------------- | ----------------------------- |
| `POST /sources/:source/received-events`           | A service the app itself uses |
| `POST /connections/:connectionId/received-events` | A customer's own system       |

### Good to know

- **Each thing has one address, and the method says what happens to it.** Turning a destination off is a `PATCH` of its
  `status`, and so is handling something again. Sending something again adds an attempt. There's no `/resend` or
  `/pause`.
- **What comes in is posted to the list where it's read.** A `POST` needs the sender's signature, and a `GET` needs
  somebody who may see the log.
- **A `POST` that makes something answers 201 with a `Location`**, which is where a `GET` finds it. A sender gets a
  plain 200, since it can't read anything here.
- **201 says the attempt was made, not that the receiver accepted it.** `attempt.status` says that.
- **A delivery's address doesn't repeat its destination**, since its own id is enough to find it. `GET /deliveries`
  needs a record, since a list of everything that was sent anywhere is of no use to anybody.
- **Repeating a call:** a second `DELETE` answers 404 and changes nothing. A `PATCH` with what's already there emits
  nothing and starts nothing again. A second `POST` makes another.
- **A received event with `status: "pending"` is handled right away**, also when it was waiting for its next try. The
  answer has how that went, so its `status` can be `handled` by then. One that's being handled at that moment isn't
  handled twice, and the answer has it as it is. No other `status` can be set.
- Any other method answers 405, as in every feature.

These are for server code only:

| Call                                                               | Does                                                                                                                      | Returns                       |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| `receive({ source or connectionId, id, type, payload, headers? })` | Takes in an event [that never came](receiving.md#events-that-never-came), or one of a test, and waits until it's handled  | `{ receivedEvent, isRepeat }` |
| `removeSubject({ subjectType, subjectId, exceptEventId? })`        | Deletes the events [about a record](spec.md#removing-things) from every log, a part at a time, also those that still wait | `{ done }`                    |
| `removeOrganization({ orgId, exceptEventId? })`                    | Removes its destinations, connections and events, a part at a time                                                        | `{ done }`                    |
| `removeUser({ userId })`                                           | Takes someone's id off the destinations and connections they added                                                        | `{ done }`                    |

## What each call takes

| Call                    | Input                                                                                                                                                            |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `list`                  | `{ status?, metadata?, direction?, cursor?, limit? }`                                                                                                            |
| `create`                | `{ url, events, description?, metadata? }` or `{ queue, events, description?, metadata? }`                                                                       |
| `update`                | `{ destinationId, url?, queue?, events?, description?, metadata?, status? }`, with at least one to change. `events` and `metadata` replace all of what was there |
| `rotateSecret`          | `{ destinationId, keepPreviousHours? }`, from 0 to 168. It's 24 unless it says otherwise                                                                         |
| `listDeliveries`        | `{ destinationId, subjectType?, subjectId?, status?, from?, to?, direction?, cursor?, limit? }`                                                                  |
| `listSubjectDeliveries` | `{ subjectType, subjectId, status?, from?, to?, direction?, cursor?, limit? }`                                                                                   |
| `listAttempts`          | `{ deliveryId, direction?, cursor?, limit? }`                                                                                                                    |
| `sendTest`              | `{ destinationId, type? }`. It's `webhook.test` without one                                                                                                      |
| `listConnections`       | `{ direction?, cursor?, limit? }`                                                                                                                                |
| `createConnection`      | `{ source, description?, secret? }`                                                                                                                              |
| `updateConnection`      | `{ connectionId, description }`                                                                                                                                  |
| `addConnectionSecret`   | `{ connectionId, secret?, keepPreviousHours? }`                                                                                                                  |
| `listSourceEvents`      | `{ source, status?, from?, to?, direction?, cursor?, limit? }`                                                                                                   |
| `listConnectionEvents`  | `{ connectionId, status?, from?, to?, direction?, cursor?, limit? }`                                                                                             |
| `updateReceivedEvent`   | `{ receivedEventId, status: "pending" }`                                                                                                                         |
| The others              | The ids in the path                                                                                                                                              |

- **`url`** is up to 2,048 characters, and one that [requests can go to](spec.md#where-requests-can-go).
- **`queue`** has the `type` of the queue and what that type asks for, such as
  `{ type: "cloudflareQueues", accountId, queueId, apiToken }`, `{ type: "amazonSqs", queueUrl, roleArn }` or
  `{ type: "azureServiceBus", connectionString }`. An app that offers [no queues](queues.md) refuses it. A kind that can
  try it does so first, and nothing is saved when it doesn't work. `issues` says which field is wrong, such as
  `["queue", "roleArn"]`.
- **`queue` in `update` replaces all of it.** The token can be left out when nothing else in it changes, so what `get`
  answers can be sent back. A new account or queue needs a token again.
- **`url` is only for an address, and `queue` only for a queue.** Changing either
  [starts afresh](spec.md#on-paused-or-off), and so does turning a destination on: `failingSince` becomes `null`, and
  what waits is sent right away. While it's paused, a new address only takes effect once it's turned on.
- **`events`** has 1 to 200 names from `listEventTypes`, or `["*"]` for all of them. `update` also takes those the
  destination already has, so one that's no longer offered doesn't get in the way of the others.
- **`description`** is up to 500 characters, and `null` removes it.
- **`metadata`** is what [the app's schema](options.md#metadata) takes. It's only optional when the schema can do
  without. In `list` it's a filter: `?metadata={"formId":"form_3"}`, URL-encoded.
- **`subjectType` and `subjectId`** are a record that events are [about](spec.md#what-an-event-is-about), such as
  `formResponse` and `r_34`. `listDeliveries` takes both or neither, and also together with a `status`, such as for what
  one destination misses of a form.
- **`status`** is one value in `update`. In a filter it's a list, and a query repeats it:
  `?status=failed&status=pending`.
- **`keepPreviousHours`** is the longest that any earlier secret still counts. With `0`, all of them end now.
- **`from` and `to`** are about `createdAt`, with `from` included and `to` not.
- **`type` in `sendTest`** is an event that has an example. It doesn't have to be one the destination chose, since a
  customer may want to try it first.
- **`source` in `createConnection`** is the name of one that customers can connect, such as `shops`.
- **`secret`** is what the sender showed, up to 1,000 characters. One that this kind of sender can't have shown is
  refused. Without a `secret`, a connection refuses everything until it has one. When the sender
  [asks for a secret](#what-comes-back) instead, it can be left out, and webhooks makes one.
- **`receive`** checks no signature, and skips a type that isn't in the source's `events`. `receivedEvent` is `null`
  then. `isRepeat` says that it was there already.

Server code can pass more. From a browser, these are `INVALID_INPUT`:

| Input           | In                                                                               | For                                                                            |
| --------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `orgId`         | `list`, `create`, `listSubjectDeliveries`, `listConnections`, `createConnection` | One of an organization that nobody is acting in, such as when a job sets it up |
| `allOrgs: true` | `list`, `create`, `listSubjectDeliveries`                                        | A destination that hears from every organization                               |

**Without a `request` or an `actor`, one of these two is needed.** Otherwise a setup script would make a destination
that belongs to nobody and never hears anything. In an app without organizations, that's `orgId: null`. Such a call
isn't checked by `canManage`, as in every feature.

## Paging and sorting

- Lists come 20 at a time, or as many as `limit` says, up to 100. `cursor` is what the next call takes, and `null` on
  the last page. One that doesn't belong to the list is `INVALID_INPUT`.
- `list` and `listConnections` start with the oldest. Both lists of deliveries, `listAttempts` and both lists of
  received events start with the newest. `direction` as `asc` or `desc` changes that. Each is sorted by when it was
  made, then by `id`, and nothing else.
- `listEventTypes`, `listQueueTypes`, `listSources` and both lists of secrets always return everything. A destination or
  a connection has at most 5 secrets, and a queue none.
- A delivery that arrives while someone pages through the log doesn't move the others.
- **To see how many events wait or failed**, a page reads the counts of [the destination](#what-comes-back). There's no
  count of what arrived, since that reads a busy destination's whole log each time.

## What comes back

```ts
type WebhookDestination = {
  id: string
  orgId: string | null
  allOrgs: boolean
  /** Null for a queue. */
  url: string | null
  /** Null for an address. It has everything that was filled in, except the token. */
  queue: ({ type: string } & Record<string, string>) | null
  description: string | null
  /** The app's own data, with the type of its schema. Null without one. */
  metadata: Record<string, unknown> | null
  events: string[]
  status: "enabled" | "paused" | "disabled"
  /** Why webhooks paused or disabled it, or null when a person did. */
  statusReason: "failing" | "gone" | null
  /** Since when it has accepted nothing, or null while it does. */
  failingSince: Date | null
  /** How many events still wait for it, also while it's paused. */
  pendingCount: number
  /** How many ran out of tries. Tests aren't in it. */
  failedCount: number
  /** When the first of those that wait goes out, or null when none does or it isn't on. */
  nextAttemptTime: Date | null
  createdBy: string | null
  createdAt: Date
  updatedAt: Date
}

type WebhookSecret = {
  id: string
  destinationId: string
  createdAt: Date
  /** Null for the newest, which doesn't run out. */
  expiresAt: Date | null
}

type WebhookDelivery = {
  id: string
  destinationId: string
  event: {
    id: string
    type: string
    timestamp: Date
    isTest: boolean
    /** The records it's about, the most specific first. Empty when it names none. */
    subjects: { subjectType: string; subjectId: string }[]
  }
  status: "pending" | "delivered" | "failed"
  /** How often it was tried, "Send again" included. */
  attemptCount: number
  /** Null when nothing is planned: it's over, the destination is off, or it waits for the destination to answer. */
  nextAttemptTime: Date | null
  /**
   * How the last try went, or null before the first. Its own status is "failed" for a delivery that arrived, was sent
   * again, and was refused then.
   */
  lastAttempt: Pick<WebhookAttempt, "status" | "startTime" | "durationMs" | "statusCode" | "error"> | null
  createdAt: Date
}

type WebhookAttempt = {
  id: string
  deliveryId: string
  status: "delivered" | "failed"
  /** True for a test, and for "Send again". */
  isManual: boolean
  startTime: Date
  durationMs: number
  /** What the receiver answered, or null when it didn't. */
  statusCode: number | null
  /** Why there was no answer, or null when there was. */
  error: "TIMEOUT" | "UNREACHABLE" | "BLOCKED_ADDRESS" | "TOO_LARGE" | null
  /** The first 1 KB of it. */
  responseBody: string | null
}

type WebhookSource = {
  /** Its name in the app, such as `stripe` or `shops`. */
  name: string
  /** What kind it is, such as `shopify`. */
  type: string
  /** What the app takes from it, or `["*"]` for everything. */
  events: string[]
  /** Who makes a connection's secret: the sender shows one, or it asks for one that the app makes. */
  secretFrom: "sender" | "app"
} & (
  | {
      /** Customers can connect one of their own, and each connection has a path. */
      hasConnections: true
      path: null
    }
  | {
      hasConnections: false
      /** Where it sends to. A page puts the app's own origin in front. */
      path: string
    }
)

type WebhookConnection = {
  id: string
  orgId: string | null
  /** The name of its source. */
  source: string
  /** Where it sends to. A page puts the app's own origin in front. */
  path: string
  description: string | null
  /** False until it has a secret. It refuses everything until then. */
  hasSecret: boolean
  /** When something last came in, or null. It's up to a minute behind. */
  lastReceivedAt: Date | null
  lastRefusedAt: Date | null
  /** Why the last one that was refused was. */
  lastRefusal: "MISSING_HEADERS" | "WRONG_SIGNATURE" | "TOO_OLD" | "INVALID_BODY" | "NO_SECRET" | "RATE_LIMITED" | null
  createdBy: string | null
  createdAt: Date
  updatedAt: Date
}

type ReceivedEvent = {
  id: string
  source: string
  /** Null for one of the app's own. */
  connectionId: string | null
  orgId: string | null
  /** The sender's own id and name for it. */
  externalId: string
  type: string
  /** The few headers that its kind of source keeps. */
  headers: Record<string, string>
  status: "pending" | "handled" | "failed"
  attemptCount: number
  nextAttemptTime: Date | null
  /** What went wrong the last time, or null. */
  error: string | null
  createdAt: Date
  handledAt: Date | null
}
```

- **`create` and `rotateSecret` answer `secret` as a `WebhookSecret` with its `value`**, which is the secret itself. No
  other call has it, and nobody can read it again. For a queue it's `null`.
- **A connection's secret** is the same, with a `connectionId` instead of a `destinationId`. `createConnection` answers
  `null` for it when nobody gave one and the sender has to show it.
- **`getReceivedEvent` adds `payload`**, as the sender sent it.
- **The app's `destination.*` events have a destination without the counts**, and so does `canReceive`.
- **`getDelivery` adds `payload`**, the [body](spec.md#whats-sent) that's sent, after the app's `transform`.
- `eventTypes` is a list of `{ feature, type, hasExample }`, such as
  `{ feature: "scheduling", type: "booking.confirmed", hasExample: true }`, in the order of the app's features. The
  app's own come last, with `app` as their `feature`. A page offers a test of those that have an example. `getEventType`
  has the `example` itself, which is what its `data` looks like, or `null` for an event of the app's own without one. A
  page can group them by `feature`, with a label of its own for each, since that's an id such as `workflows`.
- `queueTypes` is a list of what the app offers, in its order, such as `{ type: "cloudflareQueues" }`. Some kinds add
  what the organization needs to know to let the app in. For `amazonSqs` that's `accountId`, `externalId` and
  `templateUrl`. A page can show only what's there, and [Queues](queues.md) has what a customer does with it.
- **`error` on Cloudflare Workers** is never `BLOCKED_ADDRESS`. Cloudflare answers for a private address itself, so that
  shows as a `statusCode` such as 403 or 530.
- A successful attempt has a `responseBody` too, since some receivers answer 200 with an error in it.

## An example

```http
POST /api/apps/webhooks/destinations
Content-Type: application/json

{ "url": "https://orders.acme.com/hooks", "events": ["booking.confirmed", "booking.cancelled"] }
```

```http
HTTP/1.1 201 Created
Location: /api/apps/webhooks/destinations/wd_41

{
  "destination": {
    "id": "wd_41",
    "orgId": "acme",
    "allOrgs": false,
    "url": "https://orders.acme.com/hooks",
    "queue": null,
    "description": null,
    "metadata": null,
    "events": ["booking.cancelled", "booking.confirmed"],
    "status": "enabled",
    "statusReason": null,
    "failingSince": null,
    "pendingCount": 0,
    "failedCount": 0,
    "nextAttemptTime": null,
    "createdBy": "u_alex",
    "createdAt": "2026-12-26T10:00:00.000Z",
    "updatedAt": "2026-12-26T10:00:00.000Z"
  },
  "secret": {
    "id": "ws_7",
    "destinationId": "wd_41",
    "createdAt": "2026-12-26T10:00:00.000Z",
    "expiresAt": null,
    "value": "whsec_4vJ0c1xq0mZ8r7n1T3bYp6s9KfWd2uLhXeGaQiVoRtE="
  }
}
```

## Errors

| Code              | Status | When                                                                                                                            |
| ----------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------- |
| `UNAUTHENTICATED` | 401    | Nobody is signed in                                                                                                             |
| `FORBIDDEN`       | 403    | A list, `create` or `createConnection` by someone who can't manage destinations, or a source's log by someone who can't read it |
| `NOT_FOUND`       | 404    | Anything with an id that isn't there, or that the caller can't manage, and an event type or source that isn't there             |
| `INVALID_INPUT`   | 400    | An address that requests can't go to, an event nobody can choose, or anything else that's wrong. `issues` says where            |
| `CONFLICT`        | 409    | See below                                                                                                                       |
| `LIMIT_EXCEEDED`  | 400    | More destinations or more connections than `maxPerOrg`, or a sixth secret, unless `keepPreviousHours` is `0`                    |
| `RATE_LIMITED`    | 429    | The app limits [how often](spec.md#what-isnt-covered) someone can send a test or send again                                     |

A `CONFLICT` is one of these, and its message says what to do:

- `removeSecret` for the newest secret. `rotateSecret` replaces it.
- `removeConnectionSecret` for the newest secret. `addConnectionSecret` replaces it.
- `rotateSecret` for a queue, which has none.
- `sendTest` or `resend` when the secret or the token [can't be read](spec.md#secrets) any more, so nothing can be sent.

Two more things:

- **A receiver that refuses isn't an error of the call.** `sendTest` and `resend` answer 201 with what it said. When the
  app's code fails again, `updateReceivedEvent` answers 200 with the `error`.
- **`resend` for something that's being sent at that moment sends it twice**, which every receiver has to be ready for.

Messages are short and say what to do, such as "Use an address that starts with https://."
