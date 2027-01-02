# Architecture spec

Eight improvements to core and the features before launch, so that they're cleaner inside and hold up with a lot of data
and a lot of apps. Most of them move something that several features do by themselves into core, where it's written and
tested once.

**Status (2026-12-29):** approved, and being built in the [build order](#build-order). The choices that were made while
writing it down are under [Settled while writing](#settled-while-writing). Throwaway versions of the risky parts were
tried on the databases, and [What was tried](#what-was-tried) says which weren't.

## In brief

- **A reminder can't get lost.** Core keeps every timer in a table of its own, so a server that stops halfway loses
  none.
- **One bad event can't hold up the rest.** Events are handled several at once, retries have their own places, and one
  that keeps failing is set aside after three days, where the app can look at it and try it again.
- **The app says once that something is gone, or has moved.** Core carries that through every feature and finishes it,
  also when the server stops in between. Seven calls replace 28.
- **A deleted account keeps its history.** By default only the name comes off, and people see "Unknown". An app can keep
  names, or erase everything.
- **Only Cloudflare gets Cloudflare's limits.** The database adapter says what its database can take.
- **Every table starts with `btap_`**, so it can't clash with a table of the app.
- **Ending or moving a scheduled event happens in one place**, which fixes dates that stay on with nobody coming.
- **Pages of a list are always full**, except the last, and later pages are as fast as the first.
- **A list looks each person up once**, and the browser has one tested store for what it has loaded.
- **Every feature is tested on every database**, with CI split up so that it takes less time.
- **An app can see what Better Apps does** in its own monitoring, once it turns that on.
- **At the end, every operation is tried on very large tables**, and slow queries are tuned.

| Word          | Means                                                                                                      |
| ------------- | ---------------------------------------------------------------------------------------------------------- |
| **Event**     | Something that happened, such as `booking.confirmed`, saved until everyone who listens has handled it      |
| **Timer**     | A moment a record waits for, such as a reminder an hour before a meeting                                   |
| **Run**       | One call of `app.deliverEvents()`, which the app's scheduled job makes every minute                        |
| **Claim**     | How a run takes an event or a timer, for five minutes, so that no other run works on it                    |
| **Set aside** | Tried for three days and given up on. It's kept until the app tries it again or removes it                 |
| **Record**    | Anything of the app's that a feature works on, such as an invoice with comments. The code says **subject** |

## Settled while writing

These came up while writing the parts down, and were approved with the spec.

1. **`btap_move` has three columns, not seven:** what moves, the newest move's event, and the run that works on it. It
   passed race tests on all four databases. A version with two columns told people about the same move twice.
2. **One more small table, `btap_removed_user`**, for apps that choose to keep names. An account's name is only known to
   the sign-in provider, so core has to save it before the account is gone. The other way is a name column in every
   feature.
3. **An app on Clerk that keeps names has to call core before it deletes an account.** Clerk tells afterwards, and only
   gives the id. So when somebody deletes an account in Clerk's own dashboard, its name is lost. Better Auth and WorkOS
   don't have this problem.
4. **Two table names are shorter than in the diagram**, since they still said a word twice: `btap_scheduling_event` and
   `btap_short_links_link`.
5. **Five tables get an index on `orgId`**, so that an organization can be removed from them. Comments, reactions,
   mentions and attachments can't do that at all today.
6. **The setting for deleted accounts also covers people without one**, such as a guest who typed a name.
7. **A removal waits for older events about the same record.** Otherwise one that's still being retried could put a
   deleted answer back in the webhooks log.
8. **Core says when a removal is finished**, with an event such as `user.removed`, for apps that have to prove it.
9. **Timers get at most half of a run's time while events wait.** You chose that a run does timers first. Without this,
   thousands of reminders at nine o'clock could keep events waiting for several runs.

## Tables

### Names

Every table is called `btap_{feature}_{table}`. A feature names its tables without itself, such as `thread`, and core
puts the rest in front, so no feature can forget it. There's no setting to rename them.

| Feature       | Its tables, after `btap_{feature}_`                                                                                                                                                                               |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `comments`    | `thread`, `comment`                                                                                                                                                                                               |
| `mentions`    | `mention`                                                                                                                                                                                                         |
| `reactions`   | `reaction`                                                                                                                                                                                                        |
| `attachments` | `file`, `attachment`                                                                                                                                                                                              |
| `workflows`   | `flow`, `run`, `step`, `assignment`, `response`, `log`                                                                                                                                                            |
| `scheduling`  | `schedule`, `resource`, `event_type`, `event_type_host`, `event_type_resource`, `event_series`, `event_series_host`, `event_series_resource`, `event`, `event_resource`, `event_attendee`, `event_log`, `booking` |
| `short_links` | `link`, `click`                                                                                                                                                                                                   |
| `webhooks`    | `destination`, `subscription`, `secret`, `event`, `event_subject`, `delivery`, `attempt`, `connection`, `received_event`                                                                                          |
| `domains`     | `domain`                                                                                                                                                                                                          |

- In the generated Drizzle schema, `btap_comments_thread` is `btapCommentsThread`.
- Foreign keys are called `{table}_{column}_fk`. Drizzle's own names for them are too long for MySQL with these tables.
  Our step after the generator writes them, since the generator itself is a copy that we don't edit.
- The 50 index names that are fixed in the features' schemas go, and the generator names them after the table.
- On MySQL, dates become `datetime(3)`. They're `timestamp(3)` today, which can't hold a date after January 19, 2038.
- Calls only accept an id that fits its column. On MySQL, some columns are shorter today than what calls accept.

### Core's tables

| Table               | Columns                                                                                                                                   | One row for                                                       |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `btap_event`        | `id`, `feature`, `type`, `data`, `actor`, `author`, `silent`, `createdAt`, `availableAt`, `attempts`, `retryFor`, `lastError`, `failedAt` | Each event that somebody still has to handle                      |
| `btap_timer`        | `id`, `feature`, `type`, `recordId`, `dueAt`, `availableAt`, `attempts`, `claimId`, `lastError`, `failedAt`                               | Each record that waits for a moment                               |
| `btap_move`         | `id`, `eventId`, `claimId`                                                                                                                | Each record or guest that's being moved. It goes when that's done |
| `btap_removal`      | `id`, `createdAt`                                                                                                                         | Each thing that was just removed, for an hour                     |
| `btap_removed_user` | `id`, `name`                                                                                                                              | Each deleted account whose name the app keeps                     |

- `availableAt` is when a run can take a row, and the only index on events and timers. It's empty once a row is set
  aside.
- A run can only save work while it holds the claim. Events use the attempt number as the claim. Timers use `claimId`.
- `retryFor` lists the handlers that still need an event. A new handler skips historical retries.
- `btap_removal` keeps two people who remove the same reaction at once from telling others twice. Reactions and
  attachments each have a copy of this table today, and of the one for moves.

`betterAppsEvent`, `attachmentMove`, `attachmentRemoval`, `reactionMove` and `reactionRemoval` go. So do the columns
`scheduledEvent.nextDueAt`, `domain.checkToken` and `shortLink.expiryToken`, which only the timers needed.
`eventSeries.nextDueAt` and `domain.nextCheckAt` stay, since something else reads them.

## Timers

A feature sets a record's timer in the same write as the change that calls for it:

```ts
context.setTimer("event.due", event.id, nextDueAt)
await context.db.batchWith({ queries: [], operations: [guardedUpdateOfTheEvent] })
```

And it says what to do when the time comes:

```ts
timers: {
  "event.due": async ({ recordId, dueAt }, context) => {
    // Reads the event, sends what's due, and sets the next time in the same write.
  }
}
```

- **A record has one timer.** A booking can wait for several answers at once, so its timer is for the earliest. When it
  goes off, it handles what's over and sets the next.
- **Setting a time only makes a timer earlier.** When an event moves later, its timer still goes off at the old time,
  finds nothing to do, and sets the new one. The other way around, where the last one to set it wins, ended two in three
  bookings at the wrong time in a test with three changes at once.
- **`null` means that nothing is left to wait for.** A timer that's already due runs once more, sees that, and goes.
- **The record's own write comes first**, since only the first write of a batch decides whether anything is saved. The
  timer comes after it.
- **The handler reads the record again**, and never trusts what was true when the timer was set.

| Timer         | Feature      | Goes off for                                                                                     |
| ------------- | ------------ | ------------------------------------------------------------------------------------------------ |
| `event.due`   | `scheduling` | Reminders, and when a waitlist closes                                                            |
| `series.due`  | `scheduling` | More dates of a series, and its waitlist                                                         |
| `booking.due` | `scheduling` | A request nobody answered, and a place that was held for someone                                 |
| `run.due`     | `workflows`  | A step's deadline and its reminders, a check that has to be looked at, and an approval that ends |
| `domain.due`  | `domains`    | The next check of a domain                                                                       |
| `link.due`    | `shortLinks` | A link that expires                                                                              |

Each run does the timers that are due first, then events. While events wait, timers take at most half of its time, and
the rest of them go first in the next run.

## Events and retries

What a run does changes, and `app.deliverEvents()` stays the same.

- **Several at once.** A run handles up to ten events at a time, and stops taking new ones after 30 seconds. Today it
  handles 100, one after another, with no time limit.
- **Retries have their own places**, at most half of all, so they can't fill up a run.
- **The features' own scheduled work runs beside the events**, so slow handlers don't hold up webhooks.
- **Only failed handlers run again.** A missing handler stays pending and reports its ID through `onError`. The outbox
  commits successful handlers' deferred work and the retry list together.
- **Handlers still get an event twice now and then**, when a server stops after the work and before saving that. So they
  keep skipping ids they've had, as the README says.
- **What a handler leaves for later waits for the next run**, as it does today. Reactions relies on that.

### Trying again, and giving up

The waits are the ones webhooks already uses: 30 seconds, then twice as long each time up to an hour, then every hour.
That makes 79 tries in three days. Webhooks takes its list from core then. A timer that fails follows the same waits.

After the last try, the event or timer is set aside. It's kept, it isn't tried any more, and `onError` gets it once more
with `gaveUp: true`, so an app can alert on that alone. Tries are counted when a run takes an event, so one that stops
the server each time is set aside too, and three days in which the app was down don't count.

```ts
const { failed, cursor } = await app.failedEvents.list({ limit: 20 })
await app.failedEvents.retry({ id: failed[0].id })
await app.failedEvents.remove({ id: failed[0].id })
```

Each has `id`, `kind` (`event` or `timer`), `feature`, `type`, `recordId` for a timer, `data` for an event, `attempts`,
`lastError` and `failedAt`. They're for the app's own server code. Data of events can be private, so no feature shows
it.

## Limits from the database

The adapter says what its database can take, and core and the features go by that:

```ts
drizzleAdapter(db, { provider: "sqlite", limits: { queriesPerRequest: 10_000 } })
```

- **On D1 it's 1,000 unless the app says otherwise.** The adapter recognizes D1 by itself. Cloudflare allows 1,000
  queries on its free plan and 10,000 on a paid one, and counts a batch as one.
- **Other databases have no limit.** A run there only stops when its time is up.
- A run counts its queries, keeps enough back to save what it started, and takes nothing new after that.
- Approvals counts its own queries today, to stay under D1's old limit of 50, and several features have small pages for
  the same reason. That goes, and so does the 50 in docs and tests.

## Gone or moved

### What an app calls

| What happens                           | Call                                                   |
| -------------------------------------- | ------------------------------------------------------ |
| A record is deleted                    | `app.removeSubject({ subjectType, subjectId })`        |
| A record moves to another organization | `app.moveSubject({ subjectType, subjectId, toOrgId })` |
| Someone leaves an organization         | `app.removeMember({ orgId, userId, erase? })`          |
| An account is deleted                  | `app.removeUser({ userId, name?, erase? })`            |
| Someone without an account has to go   | `app.removePerson({ id, orgId?, erase? })`             |
| A guest signs up                       | `app.moveUser({ userId, toUserId })`                   |
| An organization is deleted             | `app.removeOrganization({ orgId })`                    |

`removeSubject` also takes `subjectIds`, up to 1,000 at a time, for a form that goes with all of its answers.

An app makes the call in the same write as its own delete, and with the event that tells others about it:

```ts
const isDeleted = await app.removeSubject(
  { subjectType: "form", subjectId: formId },
  {
    batch: [db.delete(forms).where(eq(forms.id, formId))],
    events: [{ type: "form.deleted", data: { formId } }],
    request,
    waitUntil
  }
)
```

- **Either all of it is saved, or none of it.** `batch`, `tx`, `request` and `waitUntil` work as they do in
  [`app.emit`](../packages/core/better-apps/docs/app-events.md), and so does the answer: `false` when the app's first
  write changed nothing.
- **Nothing is left to repeat.** A small removal is done right away, and a big one over the next runs.
- **Calling it again is safe.**
- The features' own calls for this go, 28 in all, such as `app.api.comments.removeSubject` and
  `app.api.shortLinks.removeOwner`.

### What goes and what stays

**A record that's deleted** takes everything on it along: comments with their reactions, mentions and files, approvals,
short links, and what webhooks has about it.

- What was saved before the removal goes. The events in the same write still go out, so other systems hear that it's
  gone. That replaces webhooks' `exceptEventId`.
- An older event about the record can still be waiting for another try. The removal stays open until that's over, and
  looks once more, so nothing comes back after it.
- An older event about the record that was set aside goes too, since it has the record's data in it.

**A record that moves** takes its comments, reactions, mentions, files and approvals to the other organization, and open
approvals are cancelled, all as today. Its short links and what webhooks logged stay with the organization they were
made in, also as today. When it moves twice, or is deleted in between, the last call counts.

**Someone who leaves one organization** keeps their name on what they did there. What waits on them stops: they aren't
asked to approve any more, and what they host or booked there from then on is cancelled. `erase: true` takes away what
they did as well.

**An account that's deleted** follows one setting, for all features or for one:

```ts
createBetterApps({
  removedUsers: { default: "removeName", workflows: "keep", attachments: "erase" }
})
```

| Level                       | What happens                                                                                       |
| --------------------------- | -------------------------------------------------------------------------------------------------- |
| `"removeName"`, the default | Their name and address come off, and they show as "Unknown". Every record, decision and file stays |
| `"keep"`                    | Their name stays too, such as for an audit                                                         |
| `"erase"`                   | Their words, files and id go. A decision stays, without who made it                                |

`removedUsers: "erase"` is short for all features. `erase: true` in a call goes before the setting. With `"removeName"`
the id stays, so an app can still erase someone later.

| Feature               | Always, at every level                                                        | `"removeName"`                                                        | `"erase"`                                           |
| --------------------- | ----------------------------------------------------------------------------- | --------------------------------------------------------------------- | --------------------------------------------------- |
| **Comments**          |                                                                               | A guest's typed name goes. An account's was never saved               | The words, name and id                              |
| **Approvals**         | Nobody waits for them any more, and later steps don't ask them                | Saved names and addresses                                             | Also the id and what they wrote. The decision stays |
| **Scheduling**        | What's still ahead is cancelled, and they're no longer a host of new bookings | Name and address on past bookings. Form answers stay, and so do hosts | Answers, comments, reasons and the id               |
| **Attachments**       | Their own files that aren't on any record go, and unfinished uploads          |                                                                       | The files they added to records                     |
| **Reactions**         |                                                                               |                                                                       | Their reactions                                     |
| **Mentions**          | Their own list of mentions goes                                               |                                                                       | The text saved with mentions they made, and the id  |
| **Short links**       | Links made for them alone stop working                                        | The name and address on those                                         | The links they own                                  |
| **Webhooks, domains** |                                                                               |                                                                       | The id of who added it                              |

- **A file on a record belongs to the record.** Someone can put a file from their own library on a record. Today,
  deleting their account takes it off again. With this, the record keeps it.
- **"Unknown" is what our docs, demos and text versions say**, where they say "Former user" today. Features leave out
  someone they can't name, so an app can show its own word.
- **People without an account** follow the same setting. Their name is saved with what they did. Often their address is
  also their id, so it goes with the name, and nobody can find them to erase the rest later. An app that has to erase
  someone passes `erase: true` right away.
- **With `"keep"`, core saves an account's name** in `btap_removed_user`, and uses it when the sign-in provider doesn't
  know someone any more. It asks the provider when `app.removeUser` is called without a `name`. `erase` removes it.

**An organization** takes everything of its own along, in every feature. Comments, reactions, mentions and attachments
get that for the first time.

**A guest who signs up** takes everything along: comments, reactions, mentions, files, approvals, bookings and links.
Today only files and bookings go with them.

### Who tells core about people

Each sign-in adapter has `accountEvents`, which the app turns on in one place:

```ts
// Better Auth
betterAuth({ plugins: [organization(), accountEvents(() => app)] })

// Clerk and WorkOS, at the address that's set in their dashboard
export const POST = accountEvents(app, { verify: verifyWebhook })
```

- They tell core when an account is deleted, when someone leaves or is removed from an organization, and when an
  organization is deleted.
- **Better Auth** has a hook for all of these, except when somebody leaves by themselves. The plugin watches that
  address.
- **Clerk and WorkOS** send webhooks. `verify` is the provider's own function, so our packages need nothing new.
- **A guest who signs up** with Better Auth's anonymous sign-in is one more line: `onLinkAccount` calls `app.moveUser`.
  Better Auth deletes the guest right after. Core finishes the move before it removes anybody who's being moved. When
  that move was set aside, the removal waits until the app tries the move again or removes it.
- **When a server stops between Better Auth's delete and the hook, core isn't told**, since those are two writes. The
  app can call `app.removeUser` itself at any time.
- An app still tells core about its own records, since only the app knows when one is deleted.

### Inside core

Each feature says how to do one part of each call, and core does the rest:

```ts
upkeep: {
  async removeSubject({ subjectType, subjectIds, limit, save }, context) {
    const threads = await threadsOn(context.db, subjectType, subjectIds, limit)
    for (const thread of threads) {
      context.emit("thread.deleted", dataOf(thread))
    }
    await save(removalOf(threads))
    return { done: threads.length < limit }
  },
  moveSubject,
  removeMember,
  removeUser,
  removePerson: null,
  moveUser,
  removeOrganization
}
```

- **All seven have to be there**, or `null` when a feature has nothing to do. A new feature that forgets one doesn't
  compile.
- **The call is an event of core's own.** It's saved, retried and set aside like any other. `retryFor` tracks the
  handlers that still need it.
- **`save` only saves while the run still holds the work.** For a move it also checks that no newer move, and no
  removal, came since. That's what `btap_move` is for: a call puts its own event in the row, so the newest one wins.
- **Features use the same calls for their own records.** When comments deletes a thread, it says so in that write, and
  reactions, attachments and approvals hear it from core. They each follow comments' events for this today.
- **When every feature is done, core emits an event** of the same name in the past tense, such as `user.removed`, under
  `core`. The features' own events that only said this go. What a browser or another system needs stays, such as
  `thread.deleted`.

## Ending and moving a scheduled event

Seven places in scheduling end or move an event today, each with its own copy of the steps, and moving a booking to
another date of a series leaves most of them out. The steps go in a small module of their own inside scheduling:

| Call          | What it does                                                                                          |
| ------------- | ----------------------------------------------------------------------------------------------------- |
| `endEvents`   | Ends events: frees the hosts and rooms, clears what was asked, writes the log and sets the timer      |
| `leaveEvents` | Looks at events that a booking left. It ends one that nobody needs, and else keeps the hosts it needs |

- **It doesn't write messages**, since a cancelled booking and a moved one have different ones. Its callers do.
- **People who were asked along go with the booking** when it moves to another date. When there isn't room for all of
  them, the move is refused as full.
- **It isn't in core**, since only scheduling has events that end.
- `test/check.ts`, which looks at the tables after every test of scheduling, gets a rule: no event is on with nobody
  coming.

## Pages of a list

Core reads a page, and features ask it to:

```ts
const { items, cursor } = await readPage(context.db, {
  model: mentionModel,
  where: [{ field: "userId", value: actor.userId }],
  sortBy: [{ field: "createdAt", direction: "desc" }],
  cursor: input.cursor,
  limit: input.limit,
  show: async (rows) => mentionsFor(actor, rows)
})
```

- **A page is only short when it's the last one.** `show` gives an item for each row, or `null` for what somebody can't
  see, and core reads on until the page is full. With 60 mentions of which 50 are hidden, people get pages of 0, 0 and
  10 today.
- **20 items unless asked, and at most 100**, in every feature. Today the first is 20 or 50, and the second 50 or 100.
- **A cursor that's broken, or from another list or order, gets `INVALID_INPUT`** with "That page cursor isn't valid."
  Some of them cause a 500 today.
- **Later pages are as fast as the first.** The adapter adds a condition that lets the database go straight to the right
  place. On D1, the page after 19,900 rows read 19,947 rows without it, and 48 with it.
- **Features stop splitting long lists of ids.** The adapter already fits those to the database.
- Approvals' inbox and the list of short links find their rows with several queries, which `readPage` lets them do. Two
  lists aren't rows of one table, and only share the cursor: webhooks' log for one record, and when rooms are taken.

It replaces eight copies.

## People, looked up once

Within one call, or while handling one event, core remembers what the sign-in provider said about each person, so nobody
is asked for twice. Approvals also asks for everybody in a list at the start. For Clerk and WorkOS each lookup goes over
the network.

| List in approvals      | Lookups today | With this |
| ---------------------- | ------------- | --------- |
| An inbox page of 20    | 87            | 3         |
| The same, for a server | 128           | 4         |
| A list of 20           | 42            | 4         |
| A list of 50           | 102           | 4         |

Nothing is remembered from one call to the next, so a new name or role counts right away. A lookup that fails is
forgotten. Scheduling's own version goes.

## One store in the browser

Scheduling, webhooks and approvals each have their own code for keeping what a browser loaded, and each gets other
moments wrong. `better-apps/client` gets `createReadStore`, and each feature only says what its lists are and what its
changes do to them.

| When this happens                                     | Today                                        | With this                                      |
| ----------------------------------------------------- | -------------------------------------------- | ---------------------------------------------- |
| Updates come faster than answers                      | Scheduling and approvals never show anything | The first answer shows, then it asks once more |
| An update comes while a list loads                    | Webhooks keeps the old list                  | It asks once more                              |
| A slow answer to a change comes after something newer | Approvals shows the older one                | The newer one stays                            |
| Somebody else signs in and makes the same change      | Scheduling and approvals can send it twice   | Each person's changes are their own            |

Approvals goes last. Its store does more, with rows filled from lists, statuses in bulk and server rendering, and it
hasn't been tried. Comments, reactions, attachments, short links and domains keep theirs. Domains' store also gets a
small fix: it drops its open calls on `reset()`.

## Tests

- **One database setup for all**, in `@better-apps/testing`. It makes the tables from the app's own schema, so a feature
  sets nothing up and its tests run on SQLite, D1, Postgres, Neon and MySQL: `vp test run --mode postgres`. That needs
  no new scripts.
- **`app.db` counts, reads and changes rows**, in place of SQL that only SQLite takes. One new helper, `onWrite`, makes
  a write fail or lets something else be saved right before it.
- **Core's delivery of events gets real databases too.** Its other tests use one that's made up in memory. These tests
  are in `@better-apps/testing`, since core can't depend on a package that depends on core.

What has to be covered, on all five databases:

| Part                    | Tests                                                                                                                                                                                          |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Retries**             | Each wait, giving up after 79 tries, trying again by hand, two runs at once, a server that stops at every step, one slow or bad event beside many good ones, and only the failed handler again |
| **Timers**              | Each kind of timer, a change while it runs, two runs at once, and a stop between any two writes                                                                                                |
| **Gone or moved**       | Each call in each feature at each level, a stop between any two parts, a move and a removal at once, two moves at once, and a guest who's deleted right after signing up                       |
| **Ending and moving**   | Each way an event ends, each way a booking moves, with hosts, rooms, requests, waitlists and people asked along, plus moves between dates in the random and race tests, which have none today  |
| **Pages**               | Random lists with hidden rows, equal dates and rows that come and go, and broken cursors                                                                                                       |
| **The browser's store** | Random mixes of loads, updates and changes, with slow and failing answers                                                                                                                      |

A test for each bug under [What this fixes](#what-this-fixes) comes first and fails, before the fix.

### CI

It takes about 15 minutes today, and 12 of those are tests that share one machine. They're split by package: one job for
checks and builds, one for scheduling, one for each demo, one for the other packages, and one for each database for the
small features. Each package's coverage is still checked in one job. That should take 5 to 6 minutes, which is an
estimate. The checks that a pull request needs are still called `verify` and `databases`.

## The performance round

Once all of this is built, every operation of every feature is tried on very large tables, on SQLite, D1, Postgres and
MySQL.

- **One script fills the tables**, with a million rows in each busy one, and with some very busy records and people
  among them, since those are what's slow in a real app.
- **It calls every operation** and writes down how long it took, how many queries it made and how many rows the database
  read. D1 charges for rows read.
- **Whatever reads far more rows than it answers with is tuned**, with an index or another query, and measured again.
- **Postgres is also tried with statistics that are out of date**, such as those it took while a table was still empty.
  It picks how to run a query by them, and scheduling's list of bookings then took over a minute in place of a second.
  Fences around parts of the query didn't help, so it needs another form. The tests take no statistics by themselves,
  which keeps this out of them but doesn't fix it for an app.
- **An index has a cost too**, since each write has to update it. So one that no operation uses goes.
- The numbers go in each feature's docs, and a test keeps the number of queries and rows from growing.

## Telemetry

An app can see what Better Apps does in the tools it already uses for monitoring: how long each call took, which queries
it made, and what failed. It's off until the app turns it on, and nothing is ever sent to us.

```ts
import { metrics, trace } from "@opentelemetry/api"
import { createBetterApps, openTelemetry } from "better-apps"

const app = createBetterApps({ database, identity, features, telemetry: openTelemetry({ trace, metrics }) })
```

On Cloudflare, an app can use the tracing that Workers has built in, without OpenTelemetry's packages:

```ts
import { createBetterApps, workersTracing } from "better-apps"
import { tracing } from "cloudflare:workers"

const app = createBetterApps({ database, identity, features, telemetry: workersTracing(tracing) })
```

### What is recorded

A **span** is one piece of work with its start, its end and what it was part of. A **metric** is a number over time, for
charts and alerts. Better Apps records a span for each of these:

| Work                                                                            | Name, such as                      | With it                                             |
| ------------------------------------------------------------------------------- | ---------------------------------- | --------------------------------------------------- |
| A call, over HTTP or from server code                                           | `comments.createThread`            | Feature, call, and where it came from               |
| A route                                                                         | `shortLinks.open`                  | Feature and route, without the address              |
| A database call                                                                 | `findMany btap_comments_thread`    | Table, kind of call, rows returned, size of a batch |
| Handling an event                                                               | `webhooks handles comment.created` | Feature, type of event, and which try it is         |
| A timer                                                                         | `workflows handles run.due`        | Feature, kind of timer, and which try it is         |
| A feature's scheduled work                                                      | `webhooks scheduled`               | Feature                                             |
| A question to the sign-in provider                                              | `identity.getUsers`                | How many people it was about                        |
| Sending a webhook                                                               | `webhooks.send`                    | Kind of destination and status code                 |
| A request to storage, a preview, a domains provider, DNS or Collaboration rooms | `attachments.storage.get`          | Feature, and a preview's status code                |

A failed one also has the error's code, such as `NOT_FOUND`, or the error's class when it has no code.

There are three metrics, each with how long the work took and how it went: `better_apps.call.duration`,
`better_apps.event.duration` and `better_apps.timer.duration`. An alert on events that were set aside needs only the
second.

**Never recorded:** what people write, names, emails, addresses, a query's values, an error's message, and ids of
people, organizations or records. An app that wants an organization's id next to these puts it on its own span for the
request, which is around ours.

### How it gets in

The app hands it over, and none of our packages depends on OpenTelemetry. Better Auth does it differently: it loads the
package by itself when it's installed. That needs no setting, but the first calls after a start aren't recorded, and it
had to ship a second version for a runtime that can't load packages that way.

Inside core, one module does all the recording. It wraps the database adapter and the sign-in adapter once, so features
don't change. Actions, routes, handlers and scheduled work also get `measure`, which webhooks uses for what it sends,
and attachments, domains and Collaboration for what they ask of storage, providers and rooms. Actions and routes need it
too, since a test event is sent by a call. The browser's packages don't contain any of it.

### What was measured

A throwaway version recorded a comment being written and a list being read, with OpenTelemetry's real API package:

- **Off:** 0.004 µs for each piece of work, which doesn't show on calls that take 0.2 to 0.6 ms with a database in
  memory.
- **On:** 5 to 25 µs more for each call, without the cost of the app's own SDK, which wasn't measured.
- The comment's text was in none of what was recorded, also when the call failed.
- Cloudflare's runtime takes the same calls, but marks a failure differently, so each has a small adapter of its own.
  Tracing is off when it runs on a computer, so whether spans nest correctly there still has to be tried on Cloudflare.

### Left out of it

- **Following an event from one request to a later retry.** The first try is already part of the request that caused it.
  A retry stands on its own.
- **A metric for database calls.** The app's database driver often has one with OpenTelemetry's own name, and then each
  query would count twice.
- **Logs.** `onError` gives an app every error already.

### New packages for tests

Four, all from OpenTelemetry, under Apache-2.0, and only for our own tests: `@opentelemetry/api`,
`@opentelemetry/sdk-trace`, `@opentelemetry/sdk-metrics` and `@opentelemetry/context-async-hooks`. The tests check what
an app's real setup would receive, and that no private text is in it.

## What this fixes

| Bug                                                                                                                | How sure                     | Fixed by           |
| ------------------------------------------------------------------------------------------------------------------ | ---------------------------- | ------------------ |
| An event's next reminder is lost for good when the server stops at the wrong moment. The same goes for a series    | Proven with a test           | Timers             |
| After a booking moves to another date, the old date stays on with nobody coming, and its host can't be booked then | Proven with a test           | Ending and moving  |
| A run that took too long can free an event while another run works on it                                           | Proven with a test           | Events and retries |
| Handlers that worked run again when another one fails                                                              | Measured                     | Events and retries |
| Deleting an account takes library files off records                                                                | Proven with a test           | Gone or moved      |
| Two moves of a record's files at once can put a file and its link in different organizations                       | By reading the code          | Gone or moved      |
| Better Booking keeps a room's photos when the server stops right after deleting the room                           | By reading the code          | Gone or moved      |
| MySQL refuses dates after January 19, 2038                                                                         | Proven with a test           | Tables             |
| MySQL refuses ids that calls accept                                                                                | Proven with a test           | Tables             |
| Some broken cursors cause a 500                                                                                    | Proven in mentions           | Pages              |
| Lists with hidden items have short or empty pages                                                                  | Proven in mentions           | Pages              |
| The four moments in the browser under [One store](#one-store-in-the-browser)                                       | Proven with a pretend server | The store          |
| Domains' browser code doesn't drop open calls on `reset()`                                                         | By reading the code          | The store          |
| Approvals lists the people it waits on in no fixed order                                                           | Seen on MySQL                | The shared tests   |

## What changes for an app

- **Every table has a new name.** An app generates its schema again. Our demos do that and start with fresh data, since
  they're there to show how things work. Nothing is written to move data from the old tables.
- **The features' own removal calls go**, and one line for the sign-in adapter comes in their place.
- **`app.failedEvents` and `removedUsers` are new.** Nothing has to be set.
- **Pages have 20 items by default.** It's 50 today in scheduling, webhooks and a thread's comments. Approvals,
  reactions, attachments, short links and lists of threads take up to 100, where it's 50 today.
- The packages are on npm, so each one that changes gets a change file.

## Left out

- **A setting to rename tables.** Better Auth has one for each table. It can be added later without breaking anything.
- **Handling events in order.** A retry can come after something newer, as it can today, and handlers look at what's
  there now.
- **Setting the waits, or how many events run at once.** Nobody has asked for it.
- **Moving the stores of comments, reactions, attachments, short links and domains.** They work differently, and moving
  them gains little.
- **Removing what other systems have**, such as a customer's own copy from a webhook. The app tells them.
- **A page for failed events in our UI.** The calls are there for an app to make one.

## Decided

All on 2026-12-29.

| Question                                       | Decision                                                                                          |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Where do limits come from?                     | The database adapter. Only D1 turns D1's on                                                       |
| Where do timers go?                            | In a table of their own in core, one for each record                                              |
| What about an event that keeps failing?        | It's set aside after three days, and kept                                                         |
| Which handlers run again?                      | Only the one that failed                                                                          |
| Who finishes a removal or a move?              | Core, after one call                                                                              |
| What about someone who leaves an organization? | What they did stays with their name, and `erase: true` takes it away                              |
| What about a deleted account?                  | Only the name comes off, and it's a setting. Approvals can't be deleted, for the audit log        |
| Which files go with an account?                | Only their own that aren't on a record                                                            |
| Who tells core about people?                   | All three sign-in adapters                                                                        |
| What are tables called?                        | `btap_{feature}_{table}`, with no word twice and no setting                                       |
| Where does ending and moving events go?        | In a module of its own inside scheduling                                                          |
| How much is tested?                            | A lot, above all retries and ending events, with one setup for every database                     |
| How do lists work?                             | The same everywhere, with full pages of 20, and up to 100                                         |
| When are queries tuned?                        | After everything else is built, with every operation on very large tables                         |
| How does an app get telemetry?                 | It turns it on in one line, with OpenTelemetry or Cloudflare's own tracing. Nothing is sent to us |

## Build order

Each step is a pull request of its own, or a few, and leaves everything working.

What a release would lock in comes first:

1. **The shared database tests**, with CI split up. Everything after this is tested on all of them from the start, and
   on Neon since step 3.
2. **Table names, dates and ids**, early, since every later step adds tables or columns. Comments' tables change here
   too: a comment is plain text, with any JSON of the app's own beside it.
3. **Limits from the adapter**, `readPage` with faster later pages, and SQLite drivers that answer at once, such as
   better-sqlite3's.
4. **Events and retries**, with `app.failedEvents`.
5. **Timers**, one feature at a time: scheduling, approvals, domains, short links.
6. **Ending and moving events** in scheduling.
7. **Gone or moved** in core, then each feature, then the sign-in adapters and the demos.
8. **The promise about versions**: what can change in an update, with a check in CI that finds what would break an app.

Then the first release. These don't change how an app uses Better Apps, so they come after it:

9. **People looked up once.**
10. **The browser's store:** scheduling, webhooks, then approvals.
11. **The performance round.**

Two more go in between:

- **Node 26 everywhere**, the published packages too, between steps 2 and 3. It's done.
- **[Telemetry](#telemetry)**, between steps 3 and 4. It's done, and
  [its own page](../packages/core/better-apps/docs/telemetry.md) says how it works. Steps 4 and 5 write events and
  timers anew, and record what they do from the start. The performance round can use its counts of queries and rows.

Each step updates the docs of what it changes. When all of it is built, those say how it works, and this page goes.

## What was tried

With throwaway code outside the repo. None of it was linted or type-checked, and none of it is in the repo.

| Part                             | What was tried                                                                                                                                | Result                                                                                          |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Timers                           | Races on SQLite, D1, Postgres and MySQL, twice each                                                                                           | No problems                                                                                     |
| Events and retries               | Races with four servers on all four databases, in two orders                                                                                  | No event lost, and no follow-up written twice                                                   |
| The same, in the features' tests | 3,410 tests of nine features                                                                                                                  | 3,402 pass. Seven expect D1's old limit of 50, and one expects a later run                      |
| `btap_move`                      | Two and three moves at once, a removal in between, and a guest who's erased right after moving, with every run doubled, on all four databases | No problems. With fewer columns, moves were told twice, and without a guard they ended up wrong |
| Table names                      | All 41 tables of the features, on Postgres, MySQL and SQLite                                                                                  | They fit, once foreign keys have short names                                                    |
| Ending and moving                | All 1,055 tests of scheduling, and random runs on all four databases                                                                          | All pass                                                                                        |
| Pages                            | 2,340 random lists on all four databases                                                                                                      | No row skipped or twice                                                                         |
| People looked up once            | The tests of eight features, on SQLite                                                                                                        | All pass, with the same answers                                                                 |
| The browser's store              | Scheduling and webhooks, with 300 random mixes each and their own tests                                                                       | No problems, after one test of webhooks was loosened that allows no second call                 |
| One database setup               | Webhooks on D1, Postgres and MySQL, and nine features that only know SQLite                                                                   | Webhooks passes. About nine in ten of the others' tests do, and most of the rest talk to SQLite |

**Not tried:**

- `upkeep` in any feature, and `app.removeSubject` and the other calls. Only the race over `btap_move` was.
- The sign-in adapters. Better Auth's hooks and the providers' webhooks were read, not run.
- The three levels for deleted accounts, and `btap_removed_user`.
- Timers and events sharing a run's time.
- The wait for older events before a removal ends.
- Approvals on the shared store, and scheduling on the shared database setup.
- The two shorter table names and `btap_workflows_flow`. The rest of the names were tried.
- D1 at Cloudflare itself. A local copy was used each time.
- How long CI takes when it's split.
