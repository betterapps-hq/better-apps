# Webhooks tables

Six tables. This page has the diagram, why each index is there, what a delete does, and what was measured.

```mermaid
erDiagram
  webhookEndpoint ||--|{ webhookSubscription : "chose"
  webhookEndpoint ||--o{ webhookSecret : "is signed for with"
  webhookEndpoint ||--o{ webhookDelivery : "gets"
  webhookEvent ||--|{ webhookDelivery : "goes out as"
  webhookDelivery ||--o{ webhookAttempt : "was tried in"

  webhookEndpoint {
    string id PK
    string orgId "null for all of them, or without any"
    boolean allOrgs
    string url "null for a queue"
    string queue "null for an address"
    string description
    string status "enabled, paused, disabled"
    date failingSince "null while it accepts events"
    date nextSendTime "null while nothing waits"
    string createdBy
    date createdAt
    date updatedAt
    date removedAt "null until it's removed"
  }
  webhookSubscription {
    string id PK
    string endpointId FK
    string eventType "or *"
  }
  webhookSecret {
    string id PK
    string endpointId FK
    string encryptedSecret
    date createdAt
    date expiresAt "null for the newest"
  }
  webhookEvent {
    string id PK "the event's own id"
    string type
    string orgId
    json author
    json data
    date timestamp "when it happened"
    date createdAt "when it was saved here"
  }
  webhookDelivery {
    string id PK
    string eventId FK
    string endpointId FK
    string status "pending, delivered, failed"
    number attemptCount
    date nextAttemptTime "null once it's over"
    date createdAt
  }
  webhookAttempt {
    string id PK
    string deliveryId FK
    boolean isManual
    date startTime
    number durationMs
    number statusCode "null without an answer"
    string error "null with an answer"
    string responseBody "the first 1 KB"
  }
```

Core's own table for events isn't in the diagram. An event waits there until webhooks has saved its deliveries.

## Columns that need a word

- **`allOrgs` isn't the same as an empty `orgId`.** In an app without organizations every endpoint has an empty `orgId`.
  In an app with them, an endpoint with an empty `orgId` gets only events outside any organization. If empty meant
  "everything", somebody without an organization could be one mistake away from everybody's events.
- **`failingSince` is when an endpoint started to refuse everything.** One success empties it. It says how often to ask
  a receiver that's down, and when to pause it.
- **`nextSendTime` is when a run should look at the endpoint again.** A run finds the few endpoints that have something
  to send without looking at any delivery, and that keeps a dead endpoint with 10,000 deliveries from hiding the others.
  It's also how a run takes an endpoint: it moves the time a minute ahead, and only one run can.
- **`removedAt`** hides an endpoint while its log is deleted a part at a time.
- **`timestamp` and `createdAt` of an event differ for an import.** A booking of last year that's imported today
  happened last year, and its log has to stay for 30 days from today.
- **`attemptCount` is counted when a try starts**, so a server that stops halfway doesn't try forever. That try has no
  `webhookAttempt`, since nobody knows how it went. A test and "Send again" don't count.
- **`status` of a delivery can't be read from its attempts** alone: `failed` means there are no tries left, and that
  depends on the app's settings and on what else the endpoint accepted.

## Indexes

| Table                 | Index                           | For                                                                      |
| --------------------- | ------------------------------- | ------------------------------------------------------------------------ |
| `webhookEndpoint`     | `orgId, createdAt`              | The endpoints of an organization: for an event, and on the settings page |
| `webhookEndpoint`     | `nextSendTime`                  | A run: which endpoints have something to send, or to delete              |
| `webhookSubscription` | `endpointId, eventType`, unique | Whether an endpoint chose an event, and what it chose                    |
| `webhookSecret`       | `endpointId`                    | The secrets to sign with                                                 |
| `webhookEvent`        | `createdAt`                     | Cleaning up: what's older than the log is kept                           |
| `webhookEvent`        | `orgId`                         | `removeOrganization`                                                     |
| `webhookDelivery`     | `eventId, endpointId`, unique   | One delivery for each endpoint, and what goes when an event is deleted   |
| `webhookDelivery`     | `endpointId, nextAttemptTime`   | A run: what's due for one endpoint, and when the next one is             |
| `webhookDelivery`     | `endpointId, createdAt`         | The log of an endpoint, newest first, and between two dates              |
| `webhookDelivery`     | `endpointId, status, createdAt` | The same for one status, such as the 3 that failed among 100,000         |
| `webhookAttempt`      | `deliveryId, startTime`         | The attempts of a delivery, newest first, and what goes with it          |

An event's own id is its key in `webhookEvent`. Core can hand webhooks the same event twice, and the second time the row
is already there, so nothing goes out twice.

An endpoint for all organizations has an empty `orgId`, so the first index finds those too. There are only a few.

## What a delete does

| Deleted                                    | Goes with it                                                                           |
| ------------------------------------------ | -------------------------------------------------------------------------------------- |
| An endpoint                                | Its subscriptions and secrets at once, then its deliveries and attempts, 500 at a time |
| An event, once it's older than the log     | Its deliveries and attempts, also those that still wait. 100 events at a time          |
| An organization, with `removeOrganization` | Its endpoints as above, and its events, 500 at a time, until it says `done`            |
| A person, with `removeUser`                | Nothing. `createdBy` becomes `null` on the endpoints they added                        |

- **An endpoint's log goes in parts** because all of it at once stops everyone else's writes on D1 and SQLite. With
  100,000 deliveries that was more than a second in the prototype. The call deletes the first 500, and runs do the rest.
- **The events stay when an endpoint goes**, since other endpoints can have them in their logs too. They go when they're
  too old.
- Each reference deletes what points to it, so nothing is left without its parent.

## How two runs share the work

D1 has no transactions that hold a row, so each step is one write that says what it expects:

- **A run takes an endpoint** by moving its `nextSendTime`, if it's still what the run read. Another run that read the
  same changes nothing, and goes on.
- **A run takes a delivery** by moving its `nextAttemptTime` a minute ahead and counting the try, if it's still
  `pending` and due. When the run stops halfway, the delivery is due again after that minute.
- **The first try right after an event** needs no such step. The deliveries are saved as taken, by the same process that
  sends them.
- **When nothing waits, a run empties `nextSendTime`**, and in the same write puts it back if a delivery came in
  meanwhile. A new event saves its deliveries first and sets `nextSendTime` after that. So one of the two always sees
  the other, and no delivery is forgotten.

## What was tested

The tables were made on SQLite, and on Cloudflare's own D1 on the same computer. SQLite was filled with 5,000 endpoints
and 300,000 events of the last 30 days, a third of them for one endpoint:

| What                                              | SQLite                              | Uses                                       |
| ------------------------------------------------- | ----------------------------------- | ------------------------------------------ |
| An event finds its endpoints and is saved         | 8 ms                                | `orgId, createdAt`, then the subscriptions |
| An organization's endpoints, with what they chose | 4 ms                                | `orgId, createdAt`                         |
| The newest 50 deliveries of 100,000               | 6 ms                                | `endpointId, createdAt`                    |
| The newest 50 that failed                         | 4 ms                                | `endpointId, status, createdAt`            |
| Endpoints that have something to send             | 3 ms                                | `nextSendTime`                             |
| What's due for one endpoint                       | Under 1 ms                          | `endpointId, nextAttemptTime`              |
| Cleaning up 100 events                            | 6 ms                                | `createdAt`, then `eventId, endpointId`    |
| Removing an endpoint with 100,000 deliveries      | 35 ms, then a run of 1.4 s in parts | `endpointId, createdAt`                    |

- **On D1**, the newest 50 of 100,000 deliveries took 3 statements, and an event with one endpoint 8. Deleting 100,000
  deliveries in parts took a run of 7 seconds in which others could write. In one statement it was 1.2 seconds in which
  nobody could.
- **Space.** 300,000 events of 800 bytes took 294 MB, and their deliveries, attempts and indexes about 70 MB.
- **What didn't work.** Asking for the endpoints with a subscription to an event read the subscriptions of every
  organization. It now looks at the organization's endpoints first. Filtering the log by event type took up to 0.7
  seconds, so it [isn't there](spec.md#left-out).

The build tests all of this on PostgreSQL and MySQL as well.
