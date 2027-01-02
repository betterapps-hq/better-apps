# Scheduling hooks

React hooks with no UI. An app makes them once, from its own app's type, the way approvals does:

```ts
// src/scheduling-hooks.ts
import { createSchedulingRepository } from "@better-apps/scheduling/react"
import type { app } from "./server/app"

export const { useAvailability, useBooking, useBookings, useEvent, useEvents } =
  createSchedulingRepository<typeof app>().views
```

`import type` means nothing from the server reaches the page. The app's client also gets scheduling's
[list of paths](api.md#what-core-needs), once, where the app makes it.

## The hooks

| Hook                                                                                                                                      | Reads                                                                                     | Does                                                                                             |
| ----------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `useAvailability({ eventTypeId, from, to, timeZone?, hostId?, resourceIds?, attendeeIds?, bookingId?, eventId?, key?, refreshOnFocus? })` | `slots`, `days`                                                                           | `book`                                                                                           |
| `useAvailability({ userIds, from, to, timeZone?, durationMinutes?, refreshOnFocus? })`                                                    | `slots` and `days`, when those people are all free                                        |                                                                                                  |
| `useBusyTimes({ resourceIds, from, to })`                                                                                                 | `busyTimes`, when [rooms are taken or closed](spec.md#resources), and by what             |                                                                                                  |
| `useBooking({ bookingId, key? })`                                                                                                         | `booking`, `events`, `viewer`                                                             | `reschedule`, `requestReschedule`, `update`, `cancel`, `confirm`, `decline`, `promote`, `answer` |
| `useBookings({ search?, status?, hostId?, direction?, … })`                                                                               | `bookings` with their `events` and `viewer`, a page at a time                             | `confirm`, `decline`, `cancel`                                                                   |
| `useEvent(eventId)`                                                                                                                       | `event`, `viewer`                                                                         | `book`, `update`, `cancel`, `invite`                                                             |
| `useEvents({ from?, to?, search?, metadata?, seriesId?, … })`                                                                             | `events`, each with its `viewer`, and `canCreate`                                         | `create`, `update`, `cancel`                                                                     |
| `useSeries(seriesId)`                                                                                                                     | `series`, `viewer`                                                                        | `book`, `update`, `cancel`, `invite`, `addAttendees`                                             |
| `useSeriesList({ from?, to?, search?, metadata?, … })`                                                                                    | `series`, each with its `viewer`, a page at a time                                        | `update`, `cancel`                                                                               |
| `useAttendees({ eventId, key? }, { status?, answer?, attended?, search? })`                                                               | `attendees`, a page at a time, and `counts`                                               | `mark`, `promote`                                                                                |
| `useAttendees({ seriesId }, { status?, answer?, search? })`                                                                               | The same, for a series [booked as a whole](spec.md#a-series-booked-as-a-whole)            | `promote`                                                                                        |
| `useEventType(eventTypeId)`                                                                                                               | `eventType`, `viewer`                                                                     | `update`                                                                                         |
| `useEventTypes({ orgId?, isArchived? })`                                                                                                  | `eventTypes`, each with its `viewer`, a page at a time, and `canCreate`                   | `create`, `update`                                                                               |
| `useSchedules(userId?)`                                                                                                                   | `schedules` and `canManage`                                                               | `create`, `update`, `remove`                                                                     |
| `useSchedule(scheduleId)`                                                                                                                 | `schedule` and `canManage`, such as for [a location's hours](spec.md#hours-of-a-location) | `update`, `remove`                                                                               |

What each `book` takes, besides `name`, `email`, `timeZone`, `person` and `additionalFields`:

| From              | Books                                                                                                                                 | Takes                                                                        |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `useAvailability` | An open slot, with the `hostId`, `resourceIds` and `attendeeIds` the hook was given. Without an `eventTypeId` there's nothing to book | `startTime`, `eventTypeId`, `recurrenceCount`, `skipTaken`, `allowConflicts` |
| `useEvent`        | A place on that date                                                                                                                  | `waitlist`, `allowConflicts`                                                 |
| `useSeries`       | Every date that's left, or the series when it's [booked as a whole](spec.md#a-series-booked-as-a-whole)                               | `waitlist`, `skipTaken`, `allowConflicts`                                    |

- **Reading** gives `state` (`idle`, `loading`, `ready` or `error`), `error` and `refresh`. Lists add `hasMore` and
  `loadMore`. Passing `null` waits, such as until someone picks a week.
- **Doing** takes what [its call](api.md#the-calls) takes, without the ids the hook was given, such as
  `cancel({ reason })`. In `useBooking`, an `eventId` makes `cancel` and `answer` about [that date only](api.md#rules),
  and `reschedule` and `requestReschedule` need one when the booking has several dates. In `useSeries`, and in `cancel`
  of `useBooking`, a `fromEventId` leaves the dates before it as they are. Each returns what changed, or `null` when it
  was refused. Only the most recently started change can set `writeError`.
- **`isPending()` is true from the click until the answer**, so a button can say "Booking…". In a list, `isPending(id)`
  says it for one of them, such as the request a host just confirmed, as in comments, reactions and attachments. What
  came of it is in the answer: `confirmed`, `pending` or `waitlisted`.
- **`days` has the slots by date**, as `[{ date: "2027-01-05", slots }]`, in the visitor's time zone, or the `timeZone`
  the page passes. Every date from `from` to `to` is there, also with no slots, so a month calendar can gray those out.
- **`useAvailability` takes a list of event types too**, such as a lesson at each of two locations. Each slot has its
  `eventTypeId`, and `book` then needs the one of the slot that was picked. With one event type, it can be left out.
- **What's on screen stays there while the next answer loads.** When someone goes to another month, or something is
  loaded again, `state` stays `ready` and `isRefreshing` is true until the answer is there, so the page doesn't jump.
  `days` still has the last month until then, so a calendar takes the month it names from `days`. A network failure sets
  `state` to `error` and keeps the previous result visible.
- **When access is denied, the calendar or list clears.** On `UNAUTHENTICATED`, `FORBIDDEN` or `NOT_FOUND`, the client
  also discards other date ranges and searches for the same read and filters. Changing months or search terms cannot
  bring back those results. This also applies to HTTP 401, 403 and 404 responses without a JSON error body. A successful
  request can show the results again.
- **`loadMore()` waits for a refresh** and uses the cursor from the refreshed list. Calls that overlap share the same
  next page. A failed refresh or a client reset cancels the waiting request.
- **With `from` and `to`, `useEvents` has everything in that time before it's `ready`.** Lists come 20 at a time, and a
  week with 30 events would otherwise show an empty Friday. Without a `to`, it's a page at a time, as in other lists.
- **`useBusyTimes` has everything from `from` to `to` before it's `ready`** too, since a room would look free in the
  part that's missing.
- **`useSchedules(null)` waits**, as in every hook, so [every location's hours](spec.md#hours-of-a-location) come from
  `client.scheduling.listSchedules({ userId: null })`.
- **In `useEvents`, `update` and `cancel` take an event from the list**, such as `update(event, { startTime })` when a
  host drags a series to 19:00, or `cancel(event, { reason })`. It keeps its length unless `durationMinutes` says
  otherwise. In `useSeriesList` they take a series from the list, and change every date that's ahead.
- **Hooks that ask for the same thing share one call and its answer**, such as a series' card and its button.
- **With `refreshOnFocus: true`, `useAvailability` loads its times again when someone comes back to the page**, such as
  after lunch. The app decides, so without it nothing loads by itself. For anything else, such as every five minutes,
  the page calls `refresh`.
- **`role` says how someone is in an event**: `host` or `attendee`. The hooks add `isHost` wherever a `viewer` has one,
  so a page can write `viewer.isHost && <EditButton />`.
- **When something is refused because it changed**, the action returns `null`, `writeError` is
  [`TAKEN`, `FULL` or `CONFLICT`](api.md#errors), and the hooks load again what it's about, so the page shows what's
  left. That goes for a booking and a move alike, and across hooks: a refused `reschedule` in `useBooking` loads the
  slots of `useAvailability` again. Something that worked does the same.
- **`book` in `useEvent` sends the `startTime` it showed**, and so does moving to another date of a series. When a host
  has moved it since, it's a `CONFLICT`, and the page shows the new time to choose again.
- **A double click books once.** The hooks make an id for each thing that's being booked and keep it until an answer
  arrives, so a second click or a retry gets the first booking back. For everything else, a second click does nothing
  while the first is still on its way.
- **`viewer` says what the caller can do**, so a page only shows buttons that work, such as "Join the waitlist" on a
  full series. In `useBookings` and `useEvents`, each one in the list has its own, so "Confirm" is only on the requests
  they can answer, and only a series they host can be dragged. `canCreate` is for a "New event" button, and `canManage`
  in `useSchedules` and `useSchedule` for "Change hours".
- **`answer({ answer, comment, proposedTime })`** says yes, no or maybe to an invitation, or yes or no to a place from
  the waitlist. With an `eventId`, it's about one date of a series booked as a whole. The `comment` is optional, and so
  is the `proposedTime` for a maybe or a no.
- **`confirm` and `decline`** answer the request that's on screen, for the dates the caller hosts, and are refused when
  it has changed since.
- **In `useBookings`, `confirm`, `decline` and `cancel` take a booking from the list**, such as `confirm(booking)` or
  `decline(booking, { reason })`. So a host answers a page of open requests without opening each one.
- **`invite({ people, comment })` takes a list of any length.** It sends a long one in
  [groups that fit](spec.md#big-changes), and returns everyone who was `alreadyIn`. When a group is too long for a
  series with many dates, or for the app's own limit, the hook makes the groups smaller. If one is refused, the people
  before it are in, and sending the whole list again only adds the rest.
- **`mark(attendees, attended)` takes one person from the list or many**, such as `mark(person, true)`, or
  `mark(attendees, true)` for everyone on the page. `null` takes a mark back.
- **`addAttendees({ people })`** gives everyone in a list [a place at once](spec.md#adding-people-to-a-series), such as
  last month's series. It sends a long one in groups too, and returns everyone who was `alreadyIn` or had `noRoom`.
- **`promote`** is for hosts and managers, and gives someone on the waitlist a place. In `useBooking`, an `eventId`
  makes it about that date only. In `useAttendees`, it takes someone from the list, as in `promote(person)`.
- **`requestReschedule({ answer, comment, proposedTime })`** is for hosts and managers. Whoever booked finds it in
  `events`, as `rescheduleRequest`. They call `reschedule` to move, or `answer` with `yes` to keep the time.
- **`book` and `answer` send the browser's time zone**, unless the page passes another `timeZone`, so the app can show
  everyone [their own time](spec.md#time-zones).
- **`hostId` and `resourceIds` with an `eventTypeId` are for hosts and managers**, such as at a front desk. So is
  `allowConflicts`, in every `book` and in `reschedule`, to
  [book over something else, or in a full series](spec.md#booking-over-a-conflict).
- **`create` in `useEvents`, and `update` of an event or a series, take `resourceIds`**, and `create` and a series'
  `update` also `resourcesByDate`, for another room on some dates. When a room is taken or closed, `writeError` lists
  the dates with the `reason`, and [`allowConflicts`](spec.md#resources) goes ahead. Making a room has no hook, since
  the app's own server does it.
- **When `update` changes the `email`**, the hook goes on with the new `key`. It's in the answer too, so the page can
  put it in its own address.

## Notes

Whatever someone types comes back from a hook. All of it is optional, and `null` when nothing was typed.

| Typed when                          | Comes back as               | From                                                                         |
| ----------------------------------- | --------------------------- | ---------------------------------------------------------------------------- |
| Moving, declining or cancelling     | `reason`                    | `useEvent` and `useEvents`, and for each date `useBooking` and `useBookings` |
| Changing something else             | `reason`                    | `useEvent` and `useEvents`                                                   |
| Inviting people                     | `invitationComment`         | `useBooking` and `useBookings`                                               |
| Answering, or proposing a time      | `comment`                   | `useBooking` and `useBookings`, and `useAttendees` for hosts and managers    |
| A host asks someone to move         | `rescheduleRequest.comment` | `useBooking` and `useBookings`                                               |
| Taking time off, or changing a date | `note`, in the `overrides`  | `useSchedules` and `useSchedule`, for whoever can see those hours            |

Each is the latest one. An app that wants to show them all keeps them from [the messages](spec.md#keeping-a-history),
which have every one.

## Where the types come from

The app gives a schema for what it keeps, and every hook knows it:

```ts
export const app = createBetterApps({
  database,
  identity,
  features: [
    scheduling({
      metadata: {
        event: z.object({ level: z.string(), inviteOnly: z.boolean().optional() })
      },
      additionalFields: z.object({
        topic: z.string(),
        seats: z.number().default(1),
        since: z.iso.datetime().optional()
      })
    })
  ]
})
```

`metadata` takes a schema for `eventType` and one for `event`, and `additionalFields` is the schema of a booking. All
are optional. A series uses the `event` schema, and its dates copy its `metadata`. In an update, new `metadata` or
`additionalFields` replace all of it.

| Where                                    | Type                                                                      | Why                       |
| ---------------------------------------- | ------------------------------------------------------------------------- | ------------------------- |
| `book({ …, additionalFields })`          | `{ topic: string; seats?: number; since?: string }`                       | What the schema accepts   |
| `useBooking(…).booking.additionalFields` | `{ topic: string; seats: number; since?: string }` or `null`              | What it returns           |
| `app.api.scheduling.getBooking()`        | The same                                                                  |                           |
| `useEvents({ metadata })`                | Any of the event schema's text, numbers, and yes or no, or a list of them | What a filter can compare |
| An app without a schema                  | `null` coming back, and passing any is an error                           |                           |
| Code that doesn't know the app           | Any JSON                                                                  |                           |

- **They're `null` where nobody was asked**: `additionalFields` on the booking of someone who was invited, and
  `metadata` on an event that a booking made. An event type always has its own `metadata`.
- **Both are kept as JSON, so a date in them is always ISO text**, on the server too. Check it with `z.iso.datetime()`,
  since `z.date()` refuses what a browser sends.
- **Scheduling's own dates**, such as `startTime` and `from`, are ISO text in the browser and a `Date` on the server.
  Calls take either one.

Mistakes the compiler catches:

```ts
client.scheduling.book({ eventId, additionalFields: {} }) // the schema needs a topic
client.scheduling.book({ eventId, seriesId, additionalFields }) // two things to book at once
client.scheduling.book({ eventTypeId, additionalFields }) // an open slot needs its startTime
client.scheduling.book({ eventTypeId, startTime: 1_800_000_000, additionalFields }) // a startTime is a date or its text
```

## What was tested

The types were compiled with the repository's TypeScript against a real `createBetterApps`: 14 checks of what comes out,
and 8 mistakes that have to be errors. Breaking a type on purpose made the checks fail, so they do notice.

They found two things the feature has to do:

- **Its own dates need `z.date()` or ISO text in the schema, not `z.coerce.date()`.** Coercion makes the input
  `unknown`, so `startTime: 42` would compile.
- **`scheduling()` without options needs `NoInfer` on what it returns.** Without it, TypeScript guesses the options from
  where the call stands, and `metadata` turns into any JSON where it should be `null`.

These were added later: `null` in `additionalFields`, comments and proposed times in answers, `requestReschedule`,
`promote`, the hooks for a series and attendees, availability of people, the filters on `metadata`, and an event's
`booking`.

**The real hooks are tested in React**, against the real calls.
