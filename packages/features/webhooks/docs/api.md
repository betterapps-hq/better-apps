# Webhooks API

16 calls a browser can make, as a RESTful API. Pages use the [hooks](hooks.md) or `client.webhooks`, and server code
uses `app.api.webhooks`. All of them reach the same calls.

## The calls

Paths start at `/api/apps/webhooks`. All of them are for whoever [can manage endpoints](spec.md#who-can-do-what).

| Method and path                                   | Call             | Does                                                | Answers                    |
| ------------------------------------------------- | ---------------- | --------------------------------------------------- | -------------------------- |
| `GET /event-types`                                | `listEventTypes` | Which events an endpoint can choose                 | `eventTypes`               |
| `GET /endpoints`                                  | `list`           | The organization's endpoints                        | `endpoints`, `cursor`      |
| `POST /endpoints`                                 | `create`         | Adds one, and makes its secret                      | 201, `endpoint`, `secret`  |
| `GET /endpoints/:endpointId`                      | `get`            | One of them                                         | `endpoint`                 |
| `PATCH /endpoints/:endpointId`                    | `update`         | Changes its address, events, description or status  | `endpoint`                 |
| `DELETE /endpoints/:endpointId`                   | `remove`         | Removes it, with its secrets and its log            | 204                        |
| `GET /endpoints/:endpointId/secrets`              | `listSecrets`    | Which secrets it's signed with, without the secrets | `secrets`                  |
| `POST /endpoints/:endpointId/secrets`             | `rollSecret`     | Makes a new one, and lets the earlier ones run out  | 201, `secret` with `value` |
| `GET /endpoints/:endpointId/secrets/:secretId`    | `getSecret`      | When it was made and when it runs out               | `secret`                   |
| `DELETE /endpoints/:endpointId/secrets/:secretId` | `removeSecret`   | Stops signing with it now                           | 204                        |
| `GET /endpoints/:endpointId/deliveries`           | `listDeliveries` | The endpoint's log                                  | `deliveries`, `cursor`     |
| `POST /endpoints/:endpointId/deliveries`          | `sendTest`       | Sends `webhook.test`, and waits for the answer      | 201, `delivery`, `attempt` |
| `GET /deliveries/:deliveryId`                     | `getDelivery`    | One delivery, with what's sent                      | `delivery`                 |
| `GET /deliveries/:deliveryId/attempts`            | `listAttempts`   | Every try of it                                     | `attempts`, `cursor`       |
| `POST /deliveries/:deliveryId/attempts`           | `resend`         | Tries it once more now, and waits for the answer    | 201, `attempt`             |
| `GET /deliveries/:deliveryId/attempts/:attemptId` | `getAttempt`     | One try, with what came back                        | `attempt`                  |

- **Each thing has one address, and the method says what happens to it.** Turning an endpoint off is a `PATCH` of its
  `status`, and sending again adds an attempt. There's no `/resend` or `/pause`.
- **A `POST` answers 201 with a `Location`**, which is where a `GET` finds what it made.
- **201 says the attempt was made, not that the receiver liked it.** `attempt.statusCode` and `delivery.status` say
  that.
- **A delivery's address doesn't repeat its endpoint**, since its own id is enough to find it.
- Any other method answers 405, as in every feature.

These are for server code only:

| Call                            | Does                                               | Returns    |
| ------------------------------- | -------------------------------------------------- | ---------- |
| `removeOrganization({ orgId })` | Removes its endpoints and events, a part at a time | `{ done }` |
| `removeUser({ userId })`        | Takes someone's id off the endpoints they added    | `{ done }` |

## What each call takes

| Call             | Input                                                                                                              |
| ---------------- | ------------------------------------------------------------------------------------------------------------------ |
| `list`           | `{ status?, direction?, cursor?, limit? }`                                                                         |
| `create`         | `{ url, events, description? }`                                                                                    |
| `update`         | `{ endpointId, url?, events?, description?, status? }`, with at least one to change. `events` replaces all of them |
| `rollSecret`     | `{ endpointId, keepPreviousHours? }`, from 0 to 168. It's 24 unless it says otherwise                              |
| `listDeliveries` | `{ endpointId, status?, from?, to?, direction?, cursor?, limit? }`                                                 |
| `listAttempts`   | `{ deliveryId, direction?, cursor?, limit? }`                                                                      |
| The others       | The ids in the path                                                                                                |

- **`url`** is up to 2,048 characters, and one that [requests can go to](spec.md#where-requests-can-go).
- **`events`** has 1 to 200 names from `listEventTypes`, or `["*"]` for all of them.
- **`description`** is up to 500 characters, and `null` removes it.
- **`status`** is a list in a filter, such as `?status=failed,pending`, and one value in `update`.
- **`from` and `to`** are about when the event was saved, with `from` included and `to` not.

Server code can pass more. From a browser, these are `INVALID_INPUT`:

| Input           | In               | For                                                                                    |
| --------------- | ---------------- | -------------------------------------------------------------------------------------- |
| `orgId`         | `list`, `create` | An endpoint of an organization that nobody is acting in, such as when a job sets it up |
| `allOrgs: true` | `list`, `create` | An endpoint that hears from every organization                                         |
| `queue`         | `create`         | One of the app's [queues](spec.md#queues), in place of a `url`. Its `secret` is `null` |

Without a `request` or an `actor`, server code isn't checked by `canManage`, as in every feature.

## Paging and sorting

- Lists come 50 at a time, or as many as `limit` says, up to 100. `cursor` is what the next call takes, and `null` on
  the last page.
- `list` starts with the oldest endpoint. `listDeliveries` and `listAttempts` start with the newest. `direction` as
  `asc` or `desc` changes that. Each is sorted by when it was made, and nothing else.
- `listEventTypes` and `listSecrets` always return everything. An endpoint has at most 5 secrets.
- A delivery that arrives while someone pages through the log doesn't move the others.

## What comes back

```ts
type WebhookEndpoint = {
  id: string
  orgId: string | null
  allOrgs: boolean
  /** Null for a queue. */
  url: string | null
  /** Null for an address. */
  queue: string | null
  description: string | null
  events: string[]
  status: "enabled" | "paused" | "disabled"
  /** Since when it has accepted nothing, or null while it does. */
  failingSince: Date | null
  createdBy: string | null
  createdAt: Date
  updatedAt: Date
}

type WebhookSecret = {
  id: string
  createdAt: Date
  /** Null for the newest, which doesn't run out. */
  expiresAt: Date | null
}

type WebhookDelivery = {
  id: string
  endpointId: string
  event: { id: string; type: string; timestamp: Date }
  status: "pending" | "delivered" | "failed"
  /** How often webhooks tried by itself. A test and "Send again" don't count. */
  attemptCount: number
  /** Null once there's nothing more to try. */
  nextAttemptTime: Date | null
  createdAt: Date
}

type WebhookAttempt = {
  id: string
  deliveryId: string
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
```

- **`secret` in the answer of `create` is the secret itself**, and `rollSecret` has it as `secret.value`. No other call
  has it, and nobody can read it again.
- **`getDelivery` adds `payload`**, the exact [body](spec.md#whats-sent) that's sent, after the app's `transform`.
- `eventTypes` is a list of `{ feature, type }`, such as `{ feature: "scheduling", type: "booking.confirmed" }`, in the
  order of the app's features. A page can group them by `feature`.
- In a delivery of a `paused` endpoint, `nextAttemptTime` can be in the past. It's sent once the endpoint is on again.
- A successful attempt has a `responseBody` too, since some receivers answer 200 with an error in it.

## An example

```http
POST /api/apps/webhooks/endpoints
Content-Type: application/json

{ "url": "https://orders.acme.com/hooks", "events": ["booking.confirmed", "booking.cancelled"] }
```

```http
HTTP/1.1 201 Created
Location: /api/apps/webhooks/endpoints/we_41

{
  "endpoint": {
    "id": "we_41",
    "orgId": "acme",
    "allOrgs": false,
    "url": "https://orders.acme.com/hooks",
    "queue": null,
    "description": null,
    "events": ["booking.cancelled", "booking.confirmed"],
    "status": "enabled",
    "failingSince": null,
    "createdBy": "u_alex",
    "createdAt": "2026-12-26T10:00:00.000Z",
    "updatedAt": "2026-12-26T10:00:00.000Z"
  },
  "secret": "whsec_4vJ0c1xq0mZ8r7n1T3bYp6s9KfWd2uLhXeGaQiVoRtE="
}
```

## Errors

| Code              | Status | When                                                                                                                 |
| ----------------- | ------ | -------------------------------------------------------------------------------------------------------------------- |
| `UNAUTHENTICATED` | 401    | Nobody is signed in                                                                                                  |
| `FORBIDDEN`       | 403    | `list`, `create` or `listEventTypes` by someone who can't manage endpoints                                           |
| `NOT_FOUND`       | 404    | An endpoint, secret, delivery or attempt that isn't there, or that the caller can't manage                           |
| `INVALID_INPUT`   | 400    | An address that requests can't go to, an event nobody can choose, or anything else that's wrong. `issues` says where |
| `CONFLICT`        | 409    | `removeSecret` for the newest secret. `rollSecret` replaces it                                                       |
| `LIMIT_EXCEEDED`  | 400    | More endpoints than `maxPerOrg`, or a sixth secret                                                                   |

- **A receiver that refuses isn't an error of the call.** `sendTest` and `resend` answer 201 with what it said.
- **`resend` for something that's being sent at that moment sends it twice**, which every receiver has to be ready for.
- Messages are short and say what to do, such as "Use an address that starts with https://."
