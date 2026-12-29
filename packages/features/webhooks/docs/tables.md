# Webhooks tables

This page has the diagram, why each index is there, what a delete does, and what was measured.

```mermaid
erDiagram
  webhookDestination ||--|{ webhookSubscription : "chose"
  webhookDestination ||--o{ webhookSecret : "is signed for with"
  webhookDestination ||--o{ webhookDelivery : "gets"
  webhookEvent ||--|{ webhookDelivery : "goes out as"
  webhookEvent ||--o{ webhookEventSubject : "is about"
  webhookDelivery ||--o{ webhookAttempt : "was tried in"
  webhookConnection ||--o{ webhookSecret : "is checked with"
  webhookConnection |o--o{ webhookReceivedEvent : "got"

  webhookDestination {
    string id PK
    string orgId "null for all of them, or without any"
    boolean allOrgs
    string url "null for a queue"
    json queue "its type and ids, null for an address"
    string encryptedCredentials "a queue's token, null without one"
    string description
    json metadata "the app's own data, null without a schema"
    string status "enabled, paused, disabled"
    string statusReason "failing, gone, or null"
    date failingSince "null while it accepts events"
    date warnedAt "when the app was told, or null"
    date nextSendTime "null while nothing waits"
    string createdBy
    date createdAt
    date updatedAt
    date removedAt "null until it's removed"
  }
  webhookSubscription {
    string id PK
    string destinationId FK
    string eventType "or *"
  }
  webhookSecret {
    string id PK
    string destinationId FK "null for a connection's"
    string connectionId FK "null for a destination's"
    string encryptedSecret
    date createdAt
    date expiresAt "null for the newest"
  }
  webhookEvent {
    string id PK "the event's own id"
    string type "empty once it's erased"
    string orgId
    json author
    json data
    boolean isTest
    date timestamp "when it happened"
    date createdAt "when it was saved here, or handed over again"
  }
  webhookEventSubject {
    string id PK
    string eventId FK
    string subjectType "such as formResponse"
    string subjectId
    date createdAt "the event's"
  }
  webhookDelivery {
    string id PK
    string eventId FK
    string destinationId FK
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
  webhookConnection {
    string id PK "part of its address"
    string source "the name in the app's code"
    string orgId "null without organizations"
    string description
    date lastReceivedAt
    date lastRefusedAt
    string lastRefusal "why, such as WRONG_SIGNATURE"
    date limitedUntil "null unless it sent too much"
    string createdBy
    date createdAt
    date updatedAt
    date removedAt "null until it's removed"
  }
  webhookReceivedEvent {
    string id PK "made from whose it is and externalId"
    string source
    string connectionId FK "null for the app's own"
    string externalId "the sender's id"
    string type "the sender's name for it"
    string orgId
    json payload
    json headers "the few a source keeps"
    string status "pending, handled, failed"
    number attemptCount
    date nextAttemptTime "null once it's over"
    string error "null while it's being handled"
    date createdAt
    date handledAt
  }
```

`webhookConnection` and `webhookReceivedEvent` are for what comes in, and the others for what's sent.

Core's own table for events isn't in the diagram. An event waits there until webhooks has saved its deliveries.

## Columns that need a word

**On a destination:**

- **`allOrgs` isn't the same as an empty `orgId`.** In an app without organizations every destination has an empty
  `orgId`. In an app with them, a destination with an empty `orgId` gets only events outside any organization. If empty
  meant "everything", somebody without an organization could be one mistake away from everybody's events.
- **`queue` is what a customer filled in, without the token**, such as
  `{ "type": "cloudflareQueues", "accountId": "…", "queueId": "…" }`. Each kind of queue asks for other things, and
  nothing searches in them, so they're in one column. The token is apart, so no list of destinations reads it by
  mistake.
- **`metadata` is the app's own**, such as `{ "formId": "form_3" }`. A list that's filtered by it looks through that
  organization's destinations, so it needs no index.
- **`failingSince` is since when a destination has accepted nothing.** It says how often to ask a receiver that's down,
  and when to pause it. One success empties it. So does turning the destination on, a new address or queue, and the last
  try of an event when no other that still waits was refused.
- **`warnedAt`** keeps the app from hearing about the same outage twice. It's emptied with `failingSince`.
- **`nextSendTime` is when a run should look at the destination again.** A run finds the few destinations that have
  something to send without looking at any delivery, and that keeps a dead one with 10,000 deliveries from hiding the
  others.
- **`removedAt`** hides a destination while its log is deleted a part at a time.

**On the others:**

- **`timestamp` and `createdAt` of an event can differ.** Core can hand over an event an hour after it happened, and its
  log has to stay for 30 days from then.
- **Each time core hands over the same event again, its `createdAt` moves to now.** Core does that every hour for as
  long as another feature's handler fails. Without it, the row would go after 30 days, and the next time the event would
  look new and be sent again.
- **`webhookEventSubject` has one row for each record that an event names**, in the order it names them. None is made
  for a test, or for what a source hands on. Its `createdAt` is the event's own, there twice on purpose: without it, the
  newest events about a busy form can't be found without reading all of them.
- **`nextAttemptTime` in [the API](api.md#what-comes-back)** is also `null` when the destination isn't on or is being
  waited for. The column still has a time then.
- **`attemptCount` is counted when a try starts**, so a server that stops halfway doesn't try forever: when the last try
  stopped that way, the delivery becomes `failed`. Such a try has no `webhookAttempt`, since nobody knows how it went. A
  test and "Send again" don't count.
- **`status` of a delivery can't be read from its attempts** alone: `failed` means there are no tries left, and that
  depends on the app's settings and on what else the destination accepted.
- **An attempt has no `status` of its own.** Its `statusCode` says it, and [the API](api.md#what-comes-back) works it
  out.

**On what comes in:**

- **`id` of a received event is made from whose it is and `externalId`**, with SHA-256, in the form of a UUID so it fits
  in every database's key. "Whose" is the connection, or the source for the app's own. The same event has the same key
  again, so the database refuses the second one, also when both arrive at once. One customer can't take the ids of
  another either.
- **`error` is empty while an event is `pending` and somebody handles it**, and has the last error while it waits for
  the next try. One that's due without an error is from a server that stopped halfway, and that counts as a failed try.
- **`limitedUntil` is until when a connection answers 429**, after it sent [too much](receiving.md#limits) in an hour.
- **`webhookSecret` holds both kinds**: what an address's requests are signed with, and what a connection's are checked
  with. Either `destinationId` or `connectionId` is set. They're encrypted, rotated and stored again with a new key in
  the same way, so one table does it.
- **`lastReceivedAt` and `lastRefusedAt`** are written once a minute at most, so a busy connection isn't written to for
  each event. Only the first event after a refusal doesn't wait, so the page says right away that it works again.
- **A source has no row.** It's in the app's code, with its secret.

A `data` or `queue` that comes back from PostgreSQL or MySQL can have its fields in another order. Each try is signed as
it's sent, so its signature always fits.

## Indexes

| Table                  | Index                               | For                                                                                |
| ---------------------- | ----------------------------------- | ---------------------------------------------------------------------------------- |
| `webhookDestination`   | `orgId, createdAt`                  | The destinations of an organization: for an event, and on the settings page        |
| `webhookDestination`   | `nextSendTime`                      | A run: which destinations have something to send, or to delete                     |
| `webhookSubscription`  | `destinationId, eventType`, unique  | Whether a destination chose an event, and what it chose                            |
| `webhookSecret`        | `destinationId`                     | The secrets to sign with                                                           |
| `webhookSecret`        | `connectionId`                      | The secrets to check with                                                          |
| `webhookEvent`         | `createdAt`                         | Cleaning up: what's older than the log is kept                                     |
| `webhookEvent`         | `orgId`                             | `removeOrganization`                                                               |
| `webhookEventSubject`  | `subjectId, subjectType, createdAt` | What was sent about a record, newest first, and what goes when it's removed        |
| `webhookEventSubject`  | `eventId`                           | What an event is about, and what goes with it                                      |
| `webhookDelivery`      | `eventId, destinationId`, unique    | One delivery for each destination, and what goes when an event is deleted          |
| `webhookDelivery`      | `destinationId, nextAttemptTime`    | A run: what's due for one destination, and when the next one is. And how many wait |
| `webhookDelivery`      | `destinationId, createdAt`          | The log of a destination, newest first, and between two dates                      |
| `webhookDelivery`      | `destinationId, status, createdAt`  | The same for one status, such as the 3 that failed among 100,000. And how many did |
| `webhookAttempt`       | `deliveryId, startTime`             | The attempts of a delivery, newest first, and what goes with it                    |
| `webhookConnection`    | `orgId, createdAt`                  | The connections of an organization                                                 |
| `webhookConnection`    | `removedAt`                         | A run: which ones to delete the log of                                             |
| `webhookReceivedEvent` | `source, nextAttemptTime, orgId`    | A run: what's due for one source, without the customers that are busy              |
| `webhookReceivedEvent` | `source, createdAt`                 | The log of a source, newest first                                                  |
| `webhookReceivedEvent` | `source, status, createdAt`         | The same for one status                                                            |
| `webhookReceivedEvent` | `connectionId, createdAt`           | The log of a connection, its last hour, and what goes when it's deleted            |
| `webhookReceivedEvent` | `connectionId, status, createdAt`   | The same for one status                                                            |
| `webhookReceivedEvent` | `createdAt`                         | Cleaning up                                                                        |
| `webhookReceivedEvent` | `orgId`                             | `removeOrganization`                                                               |

- **An event's own id is its key in `webhookEvent`.** Core can hand webhooks the same event twice, and the second time
  the row is already there, so nothing goes out twice.
- **An event that's erased keeps its row**, with only its id and times. Core can hand it over again later, and without
  the row it would go out once more, with everything that was erased. The row goes when it's older than the log.
- **A destination for all organizations has an empty `orgId`**, so the first index finds those too. There are only a
  few.
- **`removeUser` and storing secrets again with a new key** read all destinations or secrets. Both are rare, and those
  tables are small.

### The log of one record

What was sent about a record can be found from two sides: from the events about it, or from what a destination got. The
long side takes seconds when only a few rows match, and a database can't tell which one that is. So webhooks looks
first, with two small queries that stop after 1,000 rows:

1. When the record has at most 1,000 events, it starts from those.
2. Otherwise it starts from the deliveries when only what's missing was asked for, since most of what's sent arrives, or
   when the destinations got at most 1,000 in that time.
3. When both sides are long, it starts from the events.

Both sides find the same. Every page of a list starts from the same side as its first one.

**What stays slow** is a very busy record at a destination that got more than 1,000 other events and only a few about
this record. That reads all of the record's events within the time that was asked for.

## What a delete does

| Deleted                                        | Goes with it                                                                                                                                   |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| A destination                                  | Its subscriptions, secrets and token at once, then its deliveries and attempts, 500 at a time                                                  |
| An event, once it's older than the log         | Its deliveries, attempts and what it's about, also when it still waits. 100 at a time, and 2,000 in one run                                    |
| A record, with `removeSubject`                 | The deliveries and attempts of the events about it, 500 events at a time, until it says `done`. Of those events, only their ids and times stay |
| A connection                                   | Its secrets at once, then what it got, 500 at a time                                                                                           |
| A received event, once it's older than the log | Nothing. 100 at a time, and 2,000 in one run. One that still waits goes 4 days later                                                           |
| An organization, with `removeOrganization`     | Its destinations and connections as above, its events as with a record, and its received events, 500 at a time, until it says `done`           |
| A person, with `removeUser`                    | Nothing. `createdBy` becomes `null` on the destinations and connections they added                                                             |

- **A destination's log goes in parts** because all of it at once stops everyone else's writes on D1 and SQLite. With
  100,000 deliveries that was up to 1.7 seconds in the prototype. The call deletes the first 500, and runs do the rest.
- **The events stay when a destination goes**, since other destinations can have them in their logs too. They go when
  they're too old.
- Each reference deletes what points to it, so nothing is left without its parent.

## How two runs share the work

D1 has no transactions that hold a row, so each step is one write that says what it expects:

- **A run takes a destination** by moving its `nextSendTime` a minute ahead, if it's still what the run read. Another
  run that read the same changes nothing, and goes on. It takes a queue only once it has room for a call, so whoever has
  it makes that call right away.
- **A run takes a delivery** by moving its `nextAttemptTime` a minute ahead and counting the try, if it's still
  `pending` and due. When the run stops halfway, the delivery is due again after that minute. The result is only saved
  while the run still has it.
- **The first try to an address** needs no such step. The deliveries are saved as taken, by the same process that sends
  them.
- **The first try to a queue is shared.** The process whose event sets `nextSendTime` a second ahead sends a second
  later, and takes along what others saved meanwhile. They see that it's set, and leave theirs to it. While a queue
  refuses calls, a new event doesn't bring `nextSendTime` forward, so the queue is left alone until then. In an app
  without `waitUntil`, a run makes that call. It waits for one that's due within a second, so new events don't keep it
  from what's left.
- **A turn takes up to 5 seconds.** A destination with more to send goes to the back of the line, with the current time
  as its `nextSendTime`. Its old time would put it in front of the others again.
- **Whoever saves or moves a delivery also sets `nextSendTime`**, when it's empty or later than that delivery. A run
  that's done with a destination sets it to the next delivery that waits, or empties it. After that it looks once more,
  with a query of its own, for a delivery that came in meanwhile. So one of the two always sees the other, and no
  delivery is forgotten.
- **A status changes in a write of its own**, if it's still what it was. Only the one that changed it tells the app, so
  many tries that fail at once make one `destination.paused`.
- **When a destination is turned off**, the next run makes what waits `failed`, 500 at a time.

"A minute" is `timeoutSeconds` and 45 seconds more, so a slow receiver isn't sent the same thing twice.

**What comes in** is taken in the same way: by moving `nextAttemptTime` 6 minutes ahead, if it's still what was read.
That's a minute more than `handle` has. The request that saves an event saves it as taken, and handles it itself. When
that server stops, a run finds it after those 6 minutes, and tries it again as if it had failed.

## What was tested

The tables were made on SQLite, and on Cloudflare's own D1 on the same computer. SQLite was filled with 5,000
destinations and 300,000 events of the last 30 days, a third of them for one destination:

| What                                                 | SQLite                              | Uses                                       |
| ---------------------------------------------------- | ----------------------------------- | ------------------------------------------ |
| An event finds its destinations and is saved         | 8 ms                                | `orgId, createdAt`, then the subscriptions |
| An organization's destinations, with what they chose | 4 ms                                | `orgId, createdAt`                         |
| The newest 50 deliveries of 100,000                  | 6 ms                                | `destinationId, createdAt`                 |
| The newest 50 that failed                            | 4 ms                                | `destinationId, status, createdAt`         |
| Destinations that have something to send             | 3 ms                                | `nextSendTime`                             |
| What's due for one destination                       | Under 1 ms                          | `destinationId, nextAttemptTime`           |
| Cleaning up 100 events                               | 6 ms                                | `createdAt`, then `eventId, destinationId` |
| Removing a destination with 100,000 deliveries       | 35 ms, then a run of 1.4 s in parts | `destinationId, createdAt`                 |
| Saving one that came in, of 300,000                  | 14 ms                               | Its `id`                                   |
| The newest 50 a connection got, of 100,000           | 4 ms                                | `connectionId, createdAt`                  |
| The newest 50 of those that failed                   | 1 ms                                | `connectionId, status, createdAt`          |
| The newest 50 a source got                           | 6 ms                                | `source, createdAt`                        |
| What's due for a source                              | 1 ms                                | `source, nextAttemptTime, orgId`           |

And D1, where each statement is a trip to the database:

| What                                                            | Statements                                                |
| --------------------------------------------------------------- | --------------------------------------------------------- |
| Adding a destination                                            | 5                                                         |
| An event with 1 destination, and with 10                        | 14, and 41, with core's own                               |
| An event that 1 of 500 destinations gets, by the app's own rule | 15 with core's own, as with 1 of 1, and 10,000 rows read  |
| One form's destinations of 500                                  | 2, and 500 rows read                                      |
| The newest 50 of 100,000 deliveries                             | 3, in about a tenth of a second                           |
| The newest 50 that failed or wait                               | 3                                                         |
| Removing a destination with 100,000 deliveries                  | 6, then a run of 5 seconds in parts                       |
| One that comes in for a source                                  | 1 before the answer, 1 after it                           |
| One that comes in for a connection                              | 3 before the answer, 1 after it, and 2 more once a minute |

The log of one record was measured on D1 too, with 100,000 events about two records each, an answer and its form. Nearly
all are about one busy form, and 50 about a quiet one. One destination got all of them, a second half of them, and the
other eight nothing:

| What                                                             | Time  | Rows read |
| ---------------------------------------------------------------- | ----- | --------- |
| What was sent about one answer                                   | 43 ms | 75        |
| The newest 50 about a busy form                                  | 43 ms | 2,956     |
| The newest 50 about a quiet form                                 | 46 ms | 958       |
| The same for a busy form at the busiest destination              | 51 ms | 3,064     |
| The same for a busy form at a destination that got nothing       | 22 ms | 1,005     |
| What a destination that misses 15,000 has not got of a busy form | 33 ms | 1,962     |
| The same of a quiet form                                         | 27 ms | 398       |
| The 10 destinations with their counts                            | 90 ms | 20,101    |

- **In one statement**, those 100,000 took 0.7 to 1.7 seconds, in which nobody else could write.
- **Space.** A million events of 1 KB with one delivery each take 2.2 GB, and 3.4 GB when every receiver answers with 1
  KB. Two records for each event add about a third to that, and one adds half as much.
- **Counting what failed** took 42 ms on SQLite for a destination with 10,000 that failed. Counting what arrived reads
  its whole log, so [that isn't there](spec.md#left-out).
- **A million that came in**, of 1 KB each, take about 1.7 GB. D1 counts 13 written rows for each, since every index is
  one too.
- **What didn't work.** Asking for the destinations with a subscription to an event read the subscriptions of every
  organization. It now looks at the organization's destinations first. Filtering the log by event type took up to 0.7
  seconds, so it [isn't there](spec.md#left-out).

The feature's tests make all of these queries on PostgreSQL and MySQL too. How long they take there wasn't measured.
