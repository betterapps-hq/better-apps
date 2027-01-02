# @better-apps/scheduling

Lets people book time with each other, and sign up for group events. Hosts set the hours they can be booked and make
event types, such as "Intro call", or put a group event on the calendar, such as a class. Visitors see which times are
open, book one with or without an account, and move or cancel it later. An open time is never booked twice, and a group
event never has more people than seats. Scheduling decides which times are open and what happens when something moves.
The app decides who may do what, sends the emails and draws the screens.

The [spec](docs/spec.md) has everything it does, and why.

## Usage

```ts
import { scheduling } from "@better-apps/scheduling"
import { createBetterApps } from "better-apps"
import { z } from "zod"

export const app = createBetterApps({
  database,
  identity,
  features: [
    scheduling({
      // What people answer when they book.
      additionalFields: z.object({ topic: z.string().max(500).optional() }),
      canManage: ({ actor, hosts }) => actor.roles.includes("admin") || hosts.every((id) => id === actor.userId),
      // Admins also see everyone's bookings. Without this, people see their own and those they host.
      canViewBooking: ({ actor }) => actor.roles.includes("admin"),
      // When people are busy elsewhere, such as in the calendars this app has connected.
      getBusyTimes: ({ userIds, from, to }) => calendars.busyTimes(userIds, { from, to })
    })
  ]
})
```

Ada sets the hours she can be booked, and makes something to book. Lengths are in minutes:

```ts
await client.scheduling.createSchedule({
  name: "Working hours",
  timeZone: "Europe/London",
  hours: { MO: [["09:00", "17:00"]], TU: [["09:00", "17:00"]], WE: [["09:00", "12:00"]] },
  isDefault: true
})
const { eventType } = await client.scheduling.createEventType({
  title: "Intro call",
  durationMinutes: 30,
  bufferAfter: 10,
  minimumBookingNotice: 240,
  isPublic: true
})
```

Anyone can then book it:

```ts
const { slots } = await client.scheduling.getAvailability({ eventTypeId: eventType.id, from, to })
const { booking, events, key } = await client.scheduling.book({
  eventTypeId: eventType.id,
  startTime: slots[0].startTime,
  name: "Sam Reyes",
  email: "sam@client.example",
  additionalFields: { topic: "Pricing" }
})
```

- The calls have [paths of their own](#a-restful-api), so the app's client gets their list once:
  `createBetterAppsClient<typeof app>({ http: { scheduling: schedulingHttp } })`.
- Run `better-apps generate` to add scheduling's tables to your schema. [Tables](docs/tables.md) says what each is for.
- **On SQLite and Cloudflare D1, run `PRAGMA optimize`** once the tables are there, and now and then as they fill up. It
  counts what's in them, so the database picks the right index. PostgreSQL and MySQL do that by themselves.
- **On PostgreSQL 12 to 18, turn `jit` off** for the app's role, with `ALTER ROLE my_app SET jit = off`. It compiles a
  long query before it runs it, which can take longer than the query itself. PostgreSQL 19 has it off unless you turn it
  on.
- Reminders need `app.deliverEvents()` [on a schedule](../../core/better-apps/README.md#events), such as every minute.
- **Nobody starts with hours.** Someone can't be booked until they make a schedule and say whether it's their default.
- **Limit how often a visitor can book.** Anyone can book a public event type, so check it in
  [`hooks.before.book`](#checks-before-a-call), or one script could take every open time.

## Hours

A **schedule** has weekly hours in a time zone, and `overrides` for other hours on some dates, or none:

```ts
await client.scheduling.updateSchedule({
  scheduleId,
  overrides: [
    { from: "2027-06-01", to: "2027-06-14", hours: [], note: "In Lisbon" },
    { date: "2027-12-24", hours: [["09:00", "12:00"]] }
  ]
})
```

- Someone can have several, such as one for Saturdays. Event types use the default one, unless `hosts` names another as
  `[{ userId, scheduleId }]`.
- A day without hours in the default schedule closes the others too, so time off is entered once.
- `maxPerDay` on the default schedule is the most they host in a day, whatever it's for. An event type has its own.
- `hours` on an event type narrows its host's, such as demo calls only from 15:00 to 17:00.

A location can have hours too, such as a club that opens at 10:00. It's a schedule with a `userId` of `null`, and an
event type names it with its own `scheduleId`. A time is then open when the host and the location both are:

```ts
const { schedule } = await client.scheduling.createSchedule({
  userId: null,
  name: "North Club",
  timeZone: "Europe/London",
  hours: { MO: [["10:00", "21:00"]], SA: [["09:00", "17:00"]] }
})
await client.scheduling.createEventType({ title: "Private lesson", scheduleId: schedule.id })
```

Only the app's own server can make and change those until [`canManageSchedules`](docs/options.md) says who else can.

[Schedules](docs/spec.md#schedules) and [settings](docs/spec.md#settings) have the rest.

## Several hosts

An event type can have a team. `availabilityMethod` says who attends each booking:

| `availabilityMethod` | A time is open when                                                    | Who attends                                |
| -------------------- | ---------------------------------------------------------------------- | ------------------------------------------ |
| `maxAvailability`    | Any of them is free. It's the default                                  | Whoever is free and was booked longest ago |
| `maxFairness`        | One of the half who were booked longest ago is free, if any of them is | The same                                   |
| `collective`         | All of them are free                                                   | Everyone                                   |

Hosts who take turns can also have one who's always there, and groups that each send someone. Here Ada is in every demo,
with one person from sales and one engineer:

```ts
await client.scheduling.createEventType({
  title: "Product demo",
  hosts: [
    { userId: "ada", isFixed: true },
    { userId: "grace", group: "sales" },
    { userId: "alan", group: "sales" },
    { userId: "maya", group: "engineers" },
    { userId: "omar", group: "engineers" }
  ]
})
```

- **Hosts and managers can name one of them**, such as at a front desk, with `hostId` in `getAvailability` and `book`.
- **`updateEvent({ eventId, hosts })` gives an event to someone else.** The messages say who came and who went. A call
  that's cancelled or given away doesn't count as a turn.
- **Members can ask when their colleagues are free**, without an event type:
  `getAvailability({ userIds: ["ada", "grace"], from, to, durationMinutes: 30 })`.

[Who hosts](docs/spec.md#who-hosts) has the rest.

## Group events and seats

A host puts an event on the calendar, and people sign up for it:

```ts
const { event } = await client.scheduling.createEvent({
  title: "Beginner epee",
  startTime: "2027-01-05T18:00",
  timeZone: "Europe/London",
  durationMinutes: 60,
  capacity: 12,
  isPublic: true
})
await client.scheduling.book({ eventId: event.id, name: "Sam Reyes", email: "sam@client.example" })
```

- **`capacity` is the most people it takes.** The next one is `FULL`. A host or manager can still add someone with
  `person` and `allowConflicts: true`.
- **An event type can have a `capacity` too**, such as 5 for office hours. Several people can then book the same time,
  and each slot has its `seatsLeft`.
- **A group event stays on the calendar when people leave.** A time that people booked themselves is free again once the
  last one has.
- `updateEvent` moves it with everyone in it, and `cancelEvent` cancels it for all of them. The app hears of it once,
  with everyone to tell in `people`.

### Inviting people

```ts
const { bookings, alreadyIn } = await client.scheduling.invite({
  eventId: event.id,
  people: [{ userId: "grace" }, { name: "Alan", email: "alan@client.example" }],
  comment: "Bring your own mask"
})
```

- **Each person answers `yes`, `no` or `maybe`** with `answerInvitation`, from their account or with their booking's
  `key`. Only a yes takes a seat. With a no or a maybe, they can propose another time.
- **`attendeeIds` in `getAvailability` and `book` brings colleagues along.** It finds a time when they're all free, and
  gives each of them a booking of their own, which they can still say no to.
- **`listAttendees` has who's in an event**, with their answers, and how many there are of each. Other people in it only
  see names, and only with `showAttendees`.
- **`markAttendance` says who came**, by their `bookingId`, and `attended: null` takes that back. Someone who just turns
  up is added first, with `book` and a `person`, also when it's over.

[Seats](docs/spec.md#seats), [invitations](docs/spec.md#invitations-and-answers) and
[attendance](docs/spec.md#attendance) have the rest.

## Series

With a `recurrence`, one call puts a whole series on the calendar. It's an `RRULE`, as in Google Calendar and Nylas:

```ts
const { seriesId } = await client.scheduling.createEvent({
  title: "Beginner epee",
  startTime: "2027-01-12T18:00",
  timeZone: "Europe/London",
  durationMinutes: 60,
  recurrence: "FREQ=WEEKLY;BYDAY=TU,TH;COUNT=16",
  capacity: 12,
  isPublic: true
})

// Someone signs up for every date that's left. With an `eventId`, it's for one.
await client.scheduling.book({ seriesId, name: "Sam Reyes", email: "sam@client.example" })
```

- **Each date is an event of its own**, with its own seats, attendees and hosts. `updateEvent` and `cancelEvent` change
  only that one.
- **`updateSeries` and `cancelSeries` change every date that's ahead**, or from one date on with a `fromEventId`. A date
  that was moved or changed on its own keeps what's different about it.
- **A new `startTime` moves the series with everyone in it.** Tuesdays and Thursdays at 18:00 can become Mondays and
  Wednesdays at 19:00.
- **`excludedDates` leaves days out**, such as `["2027-12-28"]` for a holiday. They're never on the calendar.
- **Another `COUNT` or `UNTIL` ends it sooner or later.** Without either it goes on, and its next dates are added by
  `app.deliverEvents()`, a year ahead.
- **`inviteToSeries` asks people to all of it**, with one message each. `addSeriesAttendees` gives everyone in a list
  their place at once, such as last month's class.
- **With `bookedAsWhole: true`, people sign up for the series**, and nobody can take a single date. It has one set of
  seats, and a date that's added later has everyone in it. `listSeriesAttendees` says who's in it. Someone who can't
  make one date says so with `answerBookingEvent`.
- **To close a series to others**, set its `closesAt` to now. Whoever is in it stays, and a host can still add people.
- When some dates are full, `book` says which and books none. `skipTaken: true` books the others.

**Appointments can repeat too**, such as six weekly sessions with the same trainer. The event type says how, with a
`recurrence` of `FREQ=WEEKLY` and the `maxOccurrences`, and whoever books says how many:

```ts
await client.scheduling.book({
  eventTypeId,
  startTime,
  recurrenceCount: 6,
  name: "Sam Reyes",
  email: "sam@client.example"
})
```

[Repeating](docs/spec.md#repeating) has the rest.

## Waitlists

An event that a host makes can have a waitlist, and so can a series that's booked as a whole:

```ts
await client.scheduling.updateEvent({ eventId: event.id, waitlist: { size: 10 } })
await client.scheduling.book({ eventId: event.id, waitlist: true, name: "Sam Reyes", email: "sam@client.example" })
```

- **With `waitlist: true`, someone gets a place if there is one, and waits if not.** `waitlistPosition` says whose turn
  comes first.
- **When a place opens, the first in line gets it at once.** With `mustConfirm`, it's held for them until they say yes,
  for 10 minutes unless `confirmWithin` says otherwise.
- **It closes an hour before the start**, or as long before as `closeBefore` says.
- `promoteBooking` lets a host give someone a place before their turn, also when it's full.

[Waitlist](docs/spec.md#waitlist) has the rest.

## Rooms

A room, a court or a camera is a resource, which only one event can use at a time. The app's server makes one for each,
and keeps its id with a record of its own, which has the name and the photos:

```ts
const { resource } = await app.api.scheduling.createResource({ scheduleId: northClub.scheduleId }, { request })
await saveRoom({ name: "Hall A", resourceId: resource.id }) // the app's own table

await client.scheduling.createEventType({ title: "Private lesson", resourceIds: [hallA] })
```

- **An event type, a series and a single event can each have `resourceIds`.** A lesson is then only open when the host
  and the hall both are. With `resourcesByDate`, some dates of a series are in another hall.
- **A hall that's taken or closed is `TAKEN`**, and the error lists each date with the `resourceId` and which of the two
  it is. With `allowConflicts: true` it's saved anyway, and the answer has the `overlaps`.
- **`listBusyTimes({ resourceIds, from, to })` says when halls are taken or closed, and by what.**
  `getAvailability({ resourceIds, from, to })` says when they're free, on their own or with people in `userIds`.
- Its hours come from [a location's schedule](#hours). Without a `scheduleId` it's always open.

An app without rooms can ignore all of this. [Resources](docs/spec.md#resources) has the rest.

## Bookings

| Call                 | Who                      | Does                                                                                                            |
| -------------------- | ------------------------ | --------------------------------------------------------------------------------------------------------------- |
| `book`               | Whoever can see it       | Books an open time, or a place in an event or a series. With `person`, a host or manager books for someone else |
| `updateBooking`      | Whoever booked, or hosts | Corrects the `name`, `email`, `timeZone` or `additionalFields`                                                  |
| `rescheduleBooking`  | Whoever booked, or hosts | Moves it to another open time                                                                                   |
| `requestReschedule`  | Hosts                    | Asks whoever booked to move: `maybe` keeps the time until they answer, and `no` frees it                        |
| `answerBookingEvent` | Whoever booked           | Keeps the time, after a host asked for another                                                                  |
| `answerInvitation`   | Whoever was invited      | Says `yes`, `no` or `maybe` to an invitation                                                                    |
| `answerRequest`      | Hosts                    | Confirms or declines a booking that [waits for an answer](#when-a-host-has-to-confirm)                          |
| `cancelBooking`      | Whoever booked, or hosts | Cancels all of it. `cancelBookingEvent` cancels one date                                                        |

- **Managers can do what hosts can.** `canManage` says who they are.
- **A time someone else just took is `TAKEN`.** The hooks load the open times again, so the page shows what's left.
- **A host can book over a conflict** with `allowConflicts: true`. The answer lists the `overlaps`.
- An event can also be changed as itself, such as its place, with `updateEvent` and `cancelEvent`. `updateEvent` with
  `status: "scheduled"` brings back a cancelled one.
- `listEvents`, `listSeries` and `listBookings` find them by time, host, event type, status, text, or the app's own
  `metadata`.
- `book` with an `idempotencyKey` can be sent twice and books once. The hooks do that by themselves.

### When a host has to confirm

With `requiresConfirmation` on the event type, a booking is `pending` until a host answers. Its time is held meanwhile:

```ts
await client.scheduling.answerRequest({ bookingId: booking.id, requestId: booking.requestId, status: "confirmed" })
```

- **A request waits until the start**, or for as many minutes as `confirmWithin` says, and is then declined. The time is
  open again at that moment, also before the timer has run.
- **Moving it asks again when whoever booked moves it**, with a new `requestId`. An answer to the old one is a
  `CONFLICT`, so nobody confirms a time they haven't seen.
- **A host who moves it, or books it for someone, has agreed.** It's confirmed at once.
- An approval or a payment can decide instead of a host. The
  [spec has an example](docs/spec.md#when-a-host-has-to-confirm) with the approvals feature.

### People without an account

Each booking has a random `key`, which stands in for a sign-in. The page that booked gets it, and later only server code
does, for the links in an email:

```ts
const { keys } = await app.api.scheduling.getBookingKeys({ bookingIds: [booking.id] })
const link = `https://app.example/bookings/${booking.id}#${keys[booking.id]}`
```

Put it after a `#`, which browsers don't send to a server or keep in its logs. Another `email` on the booking makes a
new key, so a link that went to a wrong address stops working. Someone who signs in with the same address, verified by
their provider, doesn't need it.

A short link to a booking looks its key up each time, so it still opens for whoever got it first. Turn it off when a
`booking.updated` has `email` in `changed`, and send the new address another one.

## In the browser

`@better-apps/scheduling/react` has hooks with no UI. Make them once, from the app's type:

```ts
import { createSchedulingRepository } from "@better-apps/scheduling/react"
import type { app } from "./server/app"

export const { useAvailability, useBooking, useBookings } = createSchedulingRepository<typeof app>().views
```

```tsx
function BookCall({ eventTypeId, month }: BookCallProps) {
  const { days, book, isPending, writeError } = useAvailability({ eventTypeId, from: month.start, to: month.end })
  // `days` has every date in the month, each with its open slots in the visitor's own time zone.
}
```

| Hook                                                                                 | Reads                                                                   | Does                                                                                     |
| ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `useAvailability({ eventTypeId, from, to, timeZone?, hostId?, bookingId?, … })`      | `slots` and `days`                                                      | `book`                                                                                   |
| `useAvailability({ userIds?, resourceIds?, from, to, timeZone?, durationMinutes? })` | `slots` and `days`, when those people and rooms are all free            |                                                                                          |
| `useBusyTimes({ resourceIds, from, to })`                                            | `busyTimes`, when rooms are taken or closed, and by what                |                                                                                          |
| `useBooking({ bookingId, key? })`                                                    | `booking`, `events` and `viewer`                                        | `reschedule`, `requestReschedule`, `update`, `cancel`, `confirm`, `decline` and `answer` |
| `useBookings({ from?, to?, search?, status?, … })`                                   | `bookings`, a page at a time                                            | `confirm`, `decline`, `promote` and `cancel`                                             |
| `useEvent(eventId)`                                                                  | `event` and `viewer`                                                    | `book`, `invite`, `update` and `cancel`                                                  |
| `useEvents({ from?, to?, search?, metadata?, … })`                                   | `events`, all of them with `from` and `to`, and `canCreate`             | `create`, `update` and `cancel`                                                          |
| `useSeries(seriesId)`                                                                | `series` and `viewer`                                                   | `book`, `invite`, `addAttendees`, `update` and `cancel`                                  |
| `useSeriesList({ from?, to?, search?, metadata?, … })`                               | `series`, a page at a time                                              | `update` and `cancel`                                                                    |
| `useAttendees({ eventId, key? }, { status?, answer?, attended?, search? })`          | `attendees`, a page at a time, and `counts`                             | `mark` and `promote`                                                                     |
| `useAttendees({ seriesId }, { status?, answer?, search? })`                          | The same, for a series booked as a whole                                | `promote`                                                                                |
| `useEventType(eventTypeId)`                                                          | `eventType` and `viewer`                                                | `update`                                                                                 |
| `useEventTypes({ isArchived? })`                                                     | `eventTypes`, each with its `viewer`, a page at a time, and `canCreate` | `create`, `update`                                                                       |
| `useSchedules(userId?)`                                                              | `schedules` and `canManage`                                             | `create`, `update` and `remove`                                                          |
| `useSchedule(scheduleId)`                                                            | `schedule` and `canManage`                                              | `update` and `remove`                                                                    |

- **Reading** gives `state` (`idle`, `loading`, `ready` or `error`), `error`, `isRefreshing` and `refresh`. Passing
  `null` waits. When someone goes to another month, the last one stays on screen until the next is there.
- **Doing** returns what changed, or `null` when it was refused, with the reason in `writeError`. `isPending()` is true
  until the answer is there, and in a list `isPending(id)` is about one of them.
- **`viewer` says what someone can do**, such as `canReschedule`, so a page only shows buttons that work.
- Every change loads what's on screen again, across all hooks. With `refreshOnFocus: true`, `useAvailability` also does
  when someone comes back to the page.

[Hooks](docs/hooks.md) has the details. `@better-apps/scheduling/client` has the same without React:
`createSchedulingClient(client)` exposes `load`, `show` and `write`. Identical writes share one request while it is in
flight. `reset()` cancels those requests and clears cached reads when the person changes.

`groupByDay` sorts slots into dates in any time zone, [`previewDates`](docs/spec.md#dates-before-its-saved) shows a form
which dates a `recurrence` gives before it's saved, and [`hoursOn`](docs/spec.md#hours-of-a-location) says when a
schedule is open on a date.

## The app's rules

All of these are optional. [Options](docs/options.md) has the type of everything.

| Rule                                     | Says                                                              | Without it                      |
| ---------------------------------------- | ----------------------------------------------------------------- | ------------------------------- |
| `canManage`                              | Who makes and changes event types, events and series              | People, for what only they host |
| `canView`                                | Who sees event types, events and series that aren't public        | The organization's members      |
| `canViewBooking`                         | Which bookings someone sees besides their own and those they host | None                            |
| `canBook`                                | Who can book it                                                   | Whoever sees it                 |
| `canBookWhenShared`                      | Whether a [short link](../short-links/README.md) lets them book   | It doesn't                      |
| `canViewSchedules`, `canManageSchedules` | Who sees and who changes someone's hours                          | That person                     |

`canView` and `canViewBooking` can answer with a filter in place of yes or no, such as `{ hostId: teamOf(actor) }` for a
team lead who sees their team's bookings, so the database finds only those.

`metadata` has schemas for what the app keeps with an `eventType` and an `event`, `defaults` has what a new event type
or event starts with, and `limits` the most of everything.

### Checks before a call

`hooks.before` has one for every call that changes something, and for `getAvailability`. It returns the input, changed
or not, or throws to refuse. It gets `metadata` and `additionalFields` as your schemas returned them, and what it makes
of them is saved without going through the schemas again:

```ts
scheduling({
  hooks: {
    before: {
      book: async ({ input, request }) => {
        if (request && !(await bookingLimit.allows(request))) {
          throw new SchedulingError("RATE_LIMITED", "Too many bookings. Try again in an hour.")
        }
        return input
      }
    }
  }
})
```

## Messages

Scheduling sends no emails. It tells the app what happened, with everything an email needs, through
[core's events](../../core/better-apps/README.md#events):

| Message                                                       | When                                                                                                                                                  |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `booking.requested`                                           | Someone booked or moved something that a host has to confirm                                                                                          |
| `booking.confirmed`                                           | Someone booked, or a host confirmed a request                                                                                                         |
| `booking.declined`                                            | A host said no to a request, or nobody answered in time. `endedBy` says which                                                                         |
| `booking.updated`                                             | Anything about it changed. `changed` says what                                                                                                        |
| `booking.rescheduled`                                         | It moved. This comes besides `booking.updated`                                                                                                        |
| `booking.rescheduleRequested`                                 | A host asked whoever booked to move                                                                                                                   |
| `waitlist.joined`, `waitlist.offered`, `waitlist.expired`     | Someone waits for a place, has one held for them until they say yes, or missed it                                                                     |
| `attendee.answered`                                           | Someone answered an invitation, or whoever booked kept the time                                                                                       |
| `booking.cancelled`                                           | It was cancelled. `endedBy` says who or what did it                                                                                                   |
| `event.created`                                               | A host put an event on the calendar. `book` doesn't send it                                                                                           |
| `attendee.invited`                                            | A host invited someone. Each person has their own, with the host's `comment`                                                                          |
| `attendance.marked`                                           | A host said who came                                                                                                                                  |
| `event.updated`, `event.rescheduled`, `event.cancelled`       | A host changed the event itself. Bringing one back is an update, with `status` in `changed`. So is another host, with `addedHosts` and `removedHosts` |
| `series.created`, `series.extended`                           | A series is on the calendar, or more dates of it are                                                                                                  |
| `series.updated`, `series.rescheduled`, `series.cancelled`    | A host changed the whole series, or from one date on. `events` has what changed on each date, and each of `people` the `eventIds` they're in          |
| `event.reminder`                                              | A reminder is due, from the event type's `reminders`                                                                                                  |
| `eventType.created`, `eventType.updated`, `eventType.removed` | An event type changed                                                                                                                                 |
| `schedule.created`, `schedule.updated`, `schedule.removed`    | Someone's hours changed                                                                                                                               |
| `event.removed`, `series.removed`, `booking.removed`          | Its organization was removed                                                                                                                          |
| `user.removed`, `person.removed`, `organization.removed`      | A removal is done                                                                                                                                     |

```ts
export const bookingEmails = defineFeature({
  id: "bookingEmails",
  on: {
    scheduling: {
      "booking.confirmed": ({ data }) => sendConfirmation(data.booking, data.events, data.people),
      "event.reminder": ({ data }) => sendReminder(data.event, data.people)
    } satisfies EventHandlers<SchedulingEventData>
  }
})
```

- `people` is everyone to tell besides the hosts, who are in each event's `hosts`. A message never has a `key`.
- A move sends two messages. An app that emails about both leaves out a `booking.updated` whose `changed` has
  `startTime` or `endTime`.
- When a series has very many people in it, its message comes in parts, each with some of the `people`.

Those about a booking, an event, a series or an event type say
[which organization they're about](../../core/better-apps/README.md#which-organization-an-event-is-about), so a feature
that [hears every event](../../core/better-apps/README.md#hearing-every-event) gets them, with everything in them.
**None is restricted**, so each has people's names, addresses and answers for everyone who may hear of the organization.
The `schedule.*` and `*.removed` messages stay inside.

Each names what it's about with the [types](#with-the-other-features) that comments on a booking use too. A booking's
messages name the `scheduling.booking` and its `scheduling.event`. When a booking has many dates, they name its
`scheduling.series` and not each date.

## A RESTful API

Every call has a method and a path under `/api/apps/scheduling`, such as `GET /events/:eventId` and
`PUT /bookings/:bookingId/cancellation`. [The API](docs/api.md) lists them, with what each answers and every error.
Server code calls `app.api.scheduling`.

## With the other features

Event types, events, series and bookings are subject types: `scheduling.eventType`, `scheduling.event`,
`scheduling.series` and `scheduling.booking`. So people can comment on a booking, attach documents to it, or make a
short link to an event type. `schedulingSubjectTypes` has the names.

## Removing someone

Server code removes a person's data with `removeUser({ userId })`, or `removePerson({ id })` for an address, and an
organization's with `removeOrganization({ orgId })`. Each does a part and returns `{ done }`:

```ts
while (!(await app.api.scheduling.removeUser({ userId })).done);
```

Their coming bookings are cancelled, and their name, address and what they typed are cleared. The emptied rows stay, so
other people's bookings are right, but no `key` opens them any more. The last call leaves the rest to
`app.deliverEvents()`, and `user.removed` says when that's done. `moveUser({ fromUserId, toUserId })` moves an anonymous
account's bookings to the one they sign up with, a part at a time too.

## Query repository

Use `createSchedulingRepository<typeof app>().endpoints` from `@better-apps/scheduling/query` in loaders and
`createSchedulingRepository<typeof app>()` from `@better-apps/scheduling/react` for typed hooks. Both use the
[same client cache](../../core/query/README.md).
