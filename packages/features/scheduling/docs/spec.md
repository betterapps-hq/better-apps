# Scheduling spec

`@better-apps/scheduling` puts people and times together: a call someone books, an appointment, or a group event people
sign up for, such as a class.

**Status (2026-12-25):** approved and built, [a part at a time](#build-order), then timed on each database with
[five years of data](tables.md#on-each-kind-of-database). The [README](../README.md) says how to use it.
[Tables](tables.md), the [API](api.md) and the [hooks](hooks.md) have pages of their own, and [options](options.md) has
the type of everything an app can set. [Decided](#decided) has the choices that are made.

## In brief

**Everything on the calendar is an event, with hosts and attendees.** It gets there in one of two ways:

|                | A call or appointment                                           | A group event                                                           |
| -------------- | --------------------------------------------------------------- | ----------------------------------------------------------------------- |
| **Set up**     | A host sets their hours, and an event type such as "Intro call" | A teacher puts the dates on the calendar, once or repeating             |
| **People see** | The slots that are open                                         | The dates, and how many places are left                                 |
| **Booking**    | Makes the event, and picks who hosts it                         | Takes a place, on one date, on all of them, or in the series as a whole |
| **Limits**     | Hours, notice, breaks between calls, how many a day             | The most people, and a waitlist                                         |

After that they work the same. People can move or cancel, hosts can move, cancel, invite and mark who came, and every
change sends the app a message.

**Scheduling decides** which times are open, who hosts, who gets the last place, and what happens when something moves.
**The app decides** who may do what, sends the emails, keeps its own reports, and draws the screens.

| Word            | Means                                                                                         |
| --------------- | --------------------------------------------------------------------------------------------- |
| **Schedule**    | The hours a person can be booked, or a location is open, such as Monday to Friday, 9 to 5     |
| **Event type**  | Something people can book again and again, such as "Intro call", with its hosts and rules     |
| **Resource**    | Something only one event can use at a time, such as a room                                    |
| **Slot**        | A time that's open to book, or when the people someone asks about are free                    |
| **Event**       | One thing at one time, with its hosts and attendees: a call, an appointment, or a group event |
| **Group event** | An event that hosts put on the calendar for people to sign up for, such as a class or a tour  |
| **Series**      | Events that repeat: one for each date                                                         |
| **Booking**     | What someone booked: a place in one event, or in several                                      |
| **Attendee**    | One person in one event, with their answer and whether they came                              |

Core's own [events](../../../core/better-apps/README.md#events), which tell the rest of the app that something happened,
are called **messages** on this page.

## Two examples

### A call someone books

The app turns the feature on, and says what it keeps with each booking:

```ts
export const appScheduling = scheduling({
  additionalFields: z.object({ topic: z.string().max(500).optional() }),
  canManage: ({ actor }) => actor.roles.includes("admin"),
  // Admins also see everyone's bookings. Without this, people see their own and those they host.
  canViewBooking: ({ actor }) => actor.roles.includes("admin"),
  // The times people are busy elsewhere, such as in the calendars this app has connected.
  getBusyTimes: ({ userIds, from, to }) => calendars.busyTimes(userIds, { from, to }),
  // Anyone can book, so one visitor can't be allowed to take every open slot.
  hooks: { before: { book: ({ input, request }) => limitVisitor(request).then(() => input) } }
})
```

Ada and Grace each set the hours they can be booked:

```ts
await client.scheduling.createSchedule({
  name: "Working hours",
  timeZone: "Europe/London",
  hours: { MO: [["09:00", "17:00"]], TU: [["09:00", "17:00"]], WE: [["09:00", "12:00"]] },
  isDefault: true
})
```

The sales team takes turns. Lengths are in minutes:

```ts
await app.api.scheduling.createEventType(
  {
    title: "Intro call",
    durationMinutes: 30,
    hosts: [{ userId: "ada" }, { userId: "grace" }],
    bufferAfter: 10,
    minimumBookingNotice: 240,
    isPublic: true
  },
  { request }
)
```

Anyone can book it, with or without an account:

```tsx
function BookCall({ eventTypeId, week, visitor }: BookCallProps) {
  const { slots, book } = useAvailability({ eventTypeId, from: week.start, to: week.end })
  return slots.map(({ startTime }) => (
    <button key={startTime} onClick={() => book({ startTime, ...visitor })}>
      {formatTime(startTime)}
    </button>
  ))
}
```

`visitor` is `{ name, email, additionalFields: { topic } }`. Whoever's turn it is gets the call, and the other stays
free.

### A group event that repeats

A teacher puts 16 classes on the calendar, on Tuesdays and Thursdays:

```ts
const { seriesId } = await client.scheduling.createEvent({
  title: "Beginner pottery",
  startTime: "2027-01-12T18:00",
  timeZone: "Europe/London",
  durationMinutes: 90,
  recurrence: "FREQ=WEEKLY;BYDAY=TU,TH;COUNT=16",
  hosts: [{ userId: "maya" }],
  capacity: 12,
  isPublic: true
})

// Someone signs up for one date, or for all that are left.
await client.scheduling.book({ eventId, name: "Sam Reyes", email: "sam@client.example" })
await client.scheduling.book({ seriesId, name: "Sam Reyes", email: "sam@client.example" })
```

With `bookedAsWhole: true`, people can only sign up for [all of it](#a-series-booked-as-a-whole).

## Schedules

A person can have several schedules, and one of them can be their default. Each has a name, a time zone and:

- **weekly hours**: up to [four ranges](options.md#limits) a day, such as 9:00 to 12:00 and 13:00 to 17:00. Hours that
  end at midnight and start again there are one range.
- **date overrides**: a date, or every date from one to another, with other hours, or none, such as a holiday. A `note`
  is optional
- **the most they host in a day**, with [`maxPerDay`](#how-many-a-day)

**The app decides who sees and who changes someone's hours**, with `canViewSchedules` and `canManageSchedules`. Until it
does, that's only the person. For a salon where a manager can set everyone's hours too:

```ts
canManageSchedules: ({ actor, userId }) => actor.userId === userId || actor.roles.includes("manager")
```

- Whoever can change someone's hours can see them.
- The rule replaces the default. Without the first part of that example, staff couldn't change their own hours.
- In an organization, both are only asked about its members and [its locations](#hours-of-a-location). Outside one, also
  for someone with none active, they're asked about anyone in the app. So a rule for colleagues checks that
  `actor.orgId` is set.
- A person has the same schedules in every organization, so a change shows in all of them.

**Nobody starts with a schedule, and nothing is guessed.** Someone can't be booked until they make one with their hours.
They can still host events that somebody puts on the calendar.

- **Every new schedule says whether it's the default**, with `isDefault`, as in Cal.com. Event types use the default,
  unless they name another. So someone whose only schedule is "Saturdays", and isn't their default, can be booked on
  Saturdays where an event type names it, and nowhere else.
- There's one default at most. When another schedule becomes it, the one before stops being it. With `isDefault: false`
  on the default, there's none until they choose one.

Changing a schedule changes availability at once. What's already booked stays. Hosts who used a schedule that's deleted
go back to their default, and have no open times there without one. A schedule can't be deleted while it's the default,
or while a resource or an event type uses it as [a location's](#hours-of-a-location).

### Time off

Someone who's away for two weeks enters it once, as an override without hours:

```ts
await client.scheduling.updateSchedule({
  scheduleId,
  overrides: [
    { from: "2027-06-01", to: "2027-06-14", hours: [], note: "In Lisbon" },
    { date: "2027-12-24", hours: [["09:00", "12:00"]] }
  ]
})
```

- **A day without hours in someone's default schedule closes their other schedules too**, as time off does in Cal.com.
  So a host with another one for Saturdays isn't booked on them while they're away. In a schedule that isn't the
  default, it only closes that one.
- **Other hours on a date count in their own schedule only.**
- `from` and `to` are both part of it. When several overrides are about the same day, it's closed if one of them says
  so. Two with hours for the same day are `INVALID_INPUT`.
- **The `note` is optional**, and comes back with the schedule, for whoever can see that person's hours. Visitors only
  see that there are no times.

### How many a day

Maya has six event types, and each takes at most 5 bookings a day. On its own, that could still be 30 in one day. So a
default schedule can have a `maxPerDay` too, for everything she hosts:

```ts
await client.scheduling.updateEventType({ eventTypeId: demoCall, maxPerDay: 5 })
await client.scheduling.updateSchedule({ scheduleId, maxPerDay: 8 })
```

| `maxPerDay` on             | Counts                                                                                    |
| -------------------------- | ----------------------------------------------------------------------------------------- |
| An event type              | The events of that type, for each of its hosts                                            |
| Someone's default schedule | Everything they host, whichever event type it's from, and the events and series they made |

- **Whichever is reached first closes the day.** After 5 demo calls, Maya has no slots left for those, and 3 others can
  still be booked. After 8 of anything, she has none until the next day.
- **It counts events, not people**, so a group event of 12 is one. Joining an event that's already on the calendar adds
  none, so it stays open.
- **The one in the default schedule counts for every event type**, also those that use another schedule, as a day off
  does. In a schedule that isn't the default, it does nothing.
- A day is midnight to midnight in that schedule's time zone. In a round robin, a host who has reached a limit shows no
  slots, and the others still do.
- A host can always put another event on their own calendar, or [book over the limit](#booking-over-a-conflict).
- Nobody has either limit until it's set.

### Hours for one event type

An event type uses each host's default schedule, and can narrow it with `hours` of its own. Ada works from 9 to 5, and
takes demo calls only in the last two hours of the day:

```ts
await client.scheduling.createEventType({
  title: "Demo call",
  hosts: [{ userId: "ada" }],
  hours: { MO: [["15:00", "17:00"]], WE: [["15:00", "17:00"]], FR: [["15:00", "17:00"]] }
})
```

- **A slot has to be inside both.** So a holiday or a shorter day in someone's schedule counts for demo calls too, and
  nobody has to set it twice. Her other event types still have the whole day.
- They're in each host's own time zone, and a day that's left out has no slots.
- **For calls outside someone's usual hours**, such as on Saturdays, an event type uses another of their schedules in
  place of the default, as `hosts: [{ userId, scheduleId }]`. Only someone who can see a host's schedules can pick one.

### Hours of a location

A location has a schedule too, such as a club that's open from 10:00 to 21:00. It's the same kind as a person's, with a
`userId` of `null`:

```ts
const { schedule } = await app.api.scheduling.createSchedule(
  {
    userId: null,
    name: "North Club",
    timeZone: "Europe/London",
    hours: { MO: [["10:00", "21:00"]], TU: [["10:00", "21:00"]], SA: [["09:00", "17:00"]] },
    overrides: [{ from: "2027-12-24", to: "2027-12-26", hours: [], note: "Christmas" }]
  },
  { request }
)
await saveLocation({ name: "North Club", scheduleId: schedule.id }) // the app's own table
```

- **The location itself is the app's**: its name, its address and its photos. The app keeps the `scheduleId` with it.
- **Its hours count for [the resources](#resources) that are there**, such as each room in the building. So a day it's
  closed is entered once.
- **An app that doesn't keep rooms gives them to an event type**, with a `scheduleId` of its own. A slot then has to be
  inside the location's hours and the host's. A lesson that's given at two locations is an event type for each, as in
  Nylas, and [one call](#availability) finds the times of both.
- It belongs to the organization that whoever makes it is acting in. Server code that acts for nobody names it with
  `orgId`. It has no `isDefault` or `maxPerDay`, since those are about one person.
- **Only hosts and managers see which `scheduleId` an event type has.** Others get `null`. Only a location's in the
  event type's own organization can be named, and not a person's.
- `canViewSchedules` and `canManageSchedules` are asked about it too, with its `scheduleId` and a `userId` of `null`.
  Until the app writes them, only its own server code can see or change a location's hours. Someone from another
  organization never can, whatever they say.
- **`listSchedules({ userId: null })` has every location's hours in one call**, for a page with all of them. The app's
  rules are asked about all of them first, without a `scheduleId`, and then about each, so someone can get only some.
  Server code that acts for nobody names the organization with `orgId`.
- **`hoursOn(schedule, date)` says when it's open on one date**, so a page shows the hours that bookings are held to.
  It's a plain function, from `@better-apps/scheduling` or `@better-apps/scheduling/client`, and works for a person's
  schedule too.
- **Closing a location takes away its open times, and never what's booked.** A move goes by the hours of where the event
  type is now. A host's `allowConflicts` books outside them, and they aren't listed in `overlaps`: nothing else is
  there.

```ts
import { hoursOn } from "@better-apps/scheduling/client"

hoursOn(northClub, "2027-12-25") // { hours: [], note: "Christmas" }
hoursOn(northClub, "2028-01-04") // { hours: [["10:00", "21:00"]], note: null }
```

## Availability

`getAvailability` returns `slots`, each with its `startTime` and `endTime`. It can be asked in two ways:

| Asked with                                    | Returns                                                                        |
| --------------------------------------------- | ------------------------------------------------------------------------------ |
| `{ eventTypeId, from, to }`                   | The slots someone can book, each with its `eventTypeId` and `seatsLeft`        |
| `{ userIds, from, to, durationMinutes? }`     | When one person is free, or when several people all are                        |
| `{ resourceIds, from, to, durationMinutes? }` | When a room or another [resource](#resources) is free, or when several all are |

`eventTypeId` can be a list, such as a private lesson at each of two locations. Whether a page shows those together or
asks someone to pick a location first is up to the app.

### Of an event type

A slot is open when enough hosts can take it, which depends on [how it's hosted](#who-hosts). For each of them:

- the whole event fits in the host's hours, and in the event type's own when it has them
- it fits in the hours of the event type's [location](#hours-of-a-location), when it names one
- it's at least `minimumBookingNotice` away, and no more than `availableDaysInFuture`
- the host has nothing else then: no event they host, on any event type, and none they've said yes to
- there's room for the breaks around it, both its own and those of the events it sits between
- it doesn't overlap a time from the app's [`getBusyTimes`](#busy-times)
- the host is under both [daily limits](#how-many-a-day) for that whole day, in their schedule's time zone, and is still
  in the organization

All of the event type's [resources](#resources) have to be open and free for the whole event as well.

A slot that already has an event of this type stays open while it has [seats](#seats).

- **The first slot starts when the hours do**, and the rest follow every `intervalMinutes`. Maya's hours start at 9:15,
  so a 30-minute call can start at 9:15, 9:45 and 10:15. Each range of hours counts from its own start, such as from
  13:00 after lunch. With hours of the event type's own, a location, a resource, or several hosts who all attend, it's
  the start of the time they share.
- **A daily limit counts the host's whole day**, also the hours before `from` and after `to`. A visitor's Tuesday can
  start in the middle of it, and the page would otherwise offer a slot that `book` refuses.
- **What's booked takes slots away, and never moves them.** After a call that ends at 10:00, Maya's next slot is 10:15.
- **Breaks next to each other add up.** With 10 minutes after one call and 10 before the next, they're 20 apart.

- **`attendeeIds: [userIds]` finds a time for everyone.** Each of them must be free, and within the hours of their
  default schedule if they have one. Booking gives each of them a booking of their own, as if a host had invited them
  and they'd said yes. So their time is held, and they can still say no, with `answerInvitation`. Someone in the list
  who hosts that event gets no booking and takes no seat. For a new event whose hosts take turns, there has to be a seat
  for each of them. Only people in the event type's organization can use it, so a visitor can't look up when someone is
  free. It does tell a colleague, whatever `canViewSchedules` says. An app that doesn't want that refuses `attendeeIds`
  in `hooks.before.getAvailability` and `hooks.before.book`.
- **`hostId`** returns the slots one host would take, such as for a front desk. Only hosts and managers can use it.
- **`resourceIds`** asks about other [resources](#resources) than the event type's own, such as another room. It's for
  hosts, managers and the app's own code.
- **`bookingId`** is for moving one, so its own time doesn't block it. When it has several dates, `eventId` says which
  one moves. It needs whoever booked, by their account or `key`, or a host or manager. It works for an event type that
  has since been paused or made private.
- **It never says why a time is closed**, or which host or resource is free.

The server works slots out again when someone books, so a page that was open for an hour can't book one that's gone.
`getAvailability` can use what it knew a few minutes ago about who's still in the organization. `book` asks again about
the host it picks, and tries another if that one has left.

### Of people

This needs no event type, such as for finding a time for a meeting:

```ts
// When Ada is free.
await client.scheduling.getAvailability({ userIds: ["ada"], from, to })
// When Ada and Grace are both free for half an hour.
await client.scheduling.getAvailability({ userIds: ["ada", "grace"], from, to, durationMinutes: 30 })
```

- **With a `durationMinutes`, it returns slots of that length**, one after the other from when they're free. Without
  one, it returns each whole stretch, such as 9:00 to 11:30.
- **Free means** within the hours of someone's default schedule, if they have one, and with nothing on: no event they
  host or have said yes to, no break around one, and nothing from `getBusyTimes`. That includes what they booked without
  signing in, with an address their provider has verified. Rules for booking, such as `minimumBookingNotice` and either
  `maxPerDay`, don't count.
- **Several people are only free when all of them are.** To see each person's own times, such as for a team's week, the
  app asks once for each.
- **Someone can ask about themselves, and about members of the organization they're acting in.** Nobody else can ask
  about people, so a visitor can't look up when someone is free. The app's server code can ask about anyone.
- **It tells a colleague when someone is free, whatever `canViewSchedules` says**, and never why they aren't. An app
  that doesn't want that refuses `userIds` in `hooks.before.getAvailability`.
- **A resource is asked about in the same way**, on its own or with people: when Hall A and Ada are both free, as
  `{ userIds: ["ada"], resourceIds: [hallA], from, to }`. It's free when it's open and no event has it. Members of its
  organization can ask, and the app's server code.
- Nothing is held by asking. To hold a slot, make an event at that time with `createEvent`, and `invite` the others. It
  keeps each of them busy once they say yes.

### Busy times

**`getBusyTimes` is the other side of `getAvailability`.** Scheduling asks the app when some people are busy, with the
same `userIds`, `from` and `to`. The app answers with a list of busy times, each with its `userId`, `startTime` and
`endTime`:

```ts
getBusyTimes: async ({ userIds, from, to }) => [
  { userId: "ada", startTime: "2027-01-05T10:00:00Z", endTime: "2027-01-05T11:00:00Z" },
  { userId: "grace", startTime: "2027-01-05T14:30:00Z", endTime: "2027-01-05T15:00:00Z" }
]
```

- The name is Cal.com's. Nylas calls it free/busy, and its `start_time` and `end_time` are the ones used here, as in a
  slot. Nylas also says whose each time is.
- Dates are a `Date` or ISO text. Times can overlap, or go on past `from` and `to`.
- **Someone who isn't in the list is free.** So when a person's calendar can't be read, the function throws. Then
  `getAvailability` and `book` fail too, since a guess could book someone twice.
- **An app can copy bookings into a calendar and read that calendar back.** When someone moves an event, or joins one
  that has seats, that event's own time is first taken out of what `getBusyTimes` returned.

## Time zones

**Every time is stored and returned in UTC, and each person's time zone comes with it.** So a page or an email can show
everyone their own time. Ada's 15:00 in London is 10:00 for Sam in New York, and for both it's
`2027-01-05T15:00:00.000Z`.

| Whose time zone       | Comes from                                                         | Is in                               |
| --------------------- | ------------------------------------------------------------------ | ----------------------------------- |
| A host's              | Their default schedule                                             | The event's `hosts`                 |
| Whoever booked        | `book`                                                             | The `booking`, and their `attendee` |
| Someone who's invited | Their answer, or else their default schedule                       | Their `booking` and `attendee`      |
| The event's           | Whoever made it, or its host's schedule when someone booked a slot | The `event`                         |

- **A day is the visitor's own too.** A slot at 23:30 in London is on the next day in Paris. So
  [`useAvailability`](hooks.md#the-hooks) also returns `days`, with each date in the visitor's time zone and its slots.
  Without React, `groupByDay(slots, { from, to, timeZone })` from the package does the same.
- **Hours are in the host's own time zone**, so 9 to 5 is their day wherever the visitor is, also after the clocks
  change.
- **On the night the clocks change, a local time can come twice, or not at all.** A local time that comes twice is the
  first of the two, and a moment such as `2027-10-31T01:30:00Z` says which one it is, also for the first date of
  something that repeats. One that doesn't exist is `INVALID_INPUT`. In something that repeats, that date is
  [skipped](#repeating). Weekly hours over that night are an hour shorter or longer.
- **A page asks for its visitor's days.** `from` and `to` are moments, so a Tuesday in New York runs from midnight to
  midnight there.
- A person's time zone is `null` when nobody has said it. The app can show the event's instead.
- A host's time zone is for the same people as their email address, and `hideHostEmail` doesn't hide it.
- Which time zone to show, and whether someone can pick another, is up to the page.

## Who hosts

**An event type's `availabilityMethod` says how its hosts share the bookings.** These are ways that Nylas or Cal.com
has, and there are no others here:

| Way to host                | Set up with                        | Who attends                                                             |
| -------------------------- | ---------------------------------- | ----------------------------------------------------------------------- |
| One-on-one                 | One host                           | They take every booking                                                 |
| Collective                 | `availabilityMethod: "collective"` | Everyone. A slot is open when all of them are free                      |
| Round robin                | `"maxAvailability"`, the default   | One of them. A slot is open when any of them is free                    |
| Round robin, shared evenly | `"maxFairness"`                    | One of them. Only the half who were booked longest ago show their slots |
| Fixed hosts                | `isFixed: true` on some of them    | The fixed ones every time, and one of the others                        |
| Round-robin groups         | A `group` for each host            | One from each group                                                     |
| Group event                | A [`capacity`](#seats)             | Many people at the same time                                            |

A product demo can have Ada every time, with one person from sales and one engineer:

```ts
await client.scheduling.createEventType({
  title: "Product demo",
  availabilityMethod: "maxFairness",
  hosts: [
    { userId: "ada", isFixed: true },
    { userId: "grace", group: "sales" },
    { userId: "alan", group: "sales" },
    { userId: "maya", group: "engineers" },
    { userId: "omar", group: "engineers" }
  ]
})
```

- **In a round robin, whoever was booked longest ago is picked**, of those who are free. Someone new, or back from time
  off, is next, and then waits like everyone else. They don't make up the turns they missed.
- **Any host who's free for a slot can get it**, as in Cal.com, also when it starts between two of their own. If Ben
  works from 9:15 and Ann from 9:00, with a slot every hour, Ben's 9:15 can go to Ann when it's her turn. Give them
  hours that start alike if you don't want that.
- **When many people book at the same moment, the turns can be a little out of order.** A booking that keeps losing its
  host to others takes one of the first few in line instead. Otherwise they'd all wait for the same host while other
  hosts are free.
- **With `maxFairness`, the half who were booked most recently show no slots**, such as 2 of 5. If nobody else has a
  slot between `from` and `to`, everyone's are shown. The order can change while a page is open, so `book` still takes a
  slot that was shown, as long as a host is free.
- **Each group takes its own turns**, and leaves out its own half. Hosts without a `group` are a group together. When
  nobody in one of the groups is free, the slot isn't open.
- **An event that's cancelled, or goes to another host, doesn't count as a turn**, so its host is back where they were.
  When it's brought back, that's a new turn for them.
- When two have waited equally long, their user ids decide, so the order is the same each time a page loads.
- **An appointment that repeats has the same hosts on every date.** The pick is among those free on all of them. If
  nobody is, it's `TAKEN`, with the dates, and `skipTaken` picks whoever is free on the most.
- With `collective`, `isFixed` and `group` are `INVALID_INPUT`, since everyone attends. So is a host with both. An event
  that a host makes has neither: all of its hosts attend.
- **People don't choose their host.** For a page where they pick their barber, make an event type for each barber.

**Whoever can see an event type or an event sees its hosts**, also without an account. Each has a `name` and an `image`
from the app's identity provider, so a page can say "Your call with Ada". An event type shows everyone who can host it,
and an event who does.

**A host's email address is for the people in the event**: anyone with a place or an invitation, and its hosts and
managers. Someone who's only looking never gets it. With `hideHostEmail`, the people in it don't either, as in Cal.com.

**Swapping a host** is `updateEvent({ eventId, hosts })`. Whoever does it has to host the event as it is now, or be
allowed by `canManage` for the hosts it has now. Adding someone also needs `canManage` for the hosts as they'd be after,
so hosting the event isn't enough, though a host can take someone off. Changing the hosts of an event type asks
`canManage` both times, before and after. Moving an event keeps its hosts and its resources, so its open slots are
theirs. Taking a host off an event type leaves their upcoming events with them.

## Resources

**A resource is something that only one event can use at a time**, such as a room, a court or a camera. What it is is up
to the app. Scheduling knows when it's open and which events have it. Its name, its size, its photos and which building
it's in stay in the app.

A fencing club has two buildings, each with [its own hours](#hours-of-a-location). Its server makes a resource for each
hall, once, and keeps the id with the app's own room:

```ts
const { resource } = await app.api.scheduling.createResource({ scheduleId: northClub.scheduleId }, { request })
await saveRoom({ name: "Hall A", locationId: northClub.id, resourceId: resource.id }) // the app's own table
```

**`resourceIds` says what an event uses**, and it can be set in three places:

| Set on        | Who uses it                           | Such as                                |
| ------------- | ------------------------------------- | -------------------------------------- |
| An event type | Every event that's booked from it     | Private lessons in Hall A              |
| A series      | Every date, also the ones added later | February's epee class in Hall B        |
| One event     | That event                            | The 12 February class, moved to Hall A |

`resourcesByDate` gives some dates of a series another one in the same call:

```ts
// January's class was in Hall A. February's is in Hall B, apart from the second date.
const { seriesId } = await client.scheduling.createEvent({
  title: "Intermediate epee, February",
  startTime: "2027-02-05T18:00",
  timeZone: "Europe/London",
  durationMinutes: 120,
  recurrence: "FREQ=WEEKLY;COUNT=4",
  resourceIds: [hallB],
  resourcesByDate: [{ date: "2027-02-12", resourceIds: [hallA] }]
})
// Later on, only the last date moves to Hall A.
const { events } = await client.scheduling.listEvents({ seriesId })
await client.scheduling.updateEvent({ eventId: events[3].id, resourceIds: [hallA] })
```

- **An event starts with the resources of its series or event type, and has its own from then on.** Only those count for
  what's taken. So on 12 February Hall A is taken and Hall B is free, whatever the series says.
- **`resourcesByDate` is for `createEvent` and `updateSeries`**, and it's saved with everything else in that call or not
  at all. A `date` is a day in the series' own time zone, such as `2027-02-12`. Once the series has changed, it has to
  be a day that one of its dates is planned on, or it's `INVALID_INPUT`. A date that someone moved alone goes by the day
  it was planned on. Afterwards such a date is one that was [changed on its own](#changing-a-series), so a new room for
  the series leaves it where it is.
- **Scheduling never picks a room.** When Hall B is taken on one date, only the app knows that Hall A is as big and in
  the same building.
- **It can have several, or none.** A tournament takes both halls. An app that never sets `resourceIds` doesn't have to
  know they exist.
- **It's free when it's open and no other event has it.** Without a schedule, it's always open. Breaks are for hosts, so
  one event can end at 18:00 and the next start in the same hall at 18:00.
- **Hosts and managers can name others when they book an open slot**, with `resourceIds` in `getAvailability` and
  `book`, and so can the app's own code. From anyone else that's `FORBIDDEN`, so a visitor can't take any hall they
  like.
- **When a visitor may pick Hall A or Hall B, the app passes that on.** Its server asks for the open times of the hall
  they picked, and `hooks.before.book` sets the `resourceIds` from their answer in `additionalFields`. What a hook adds
  is the app's own, so it isn't refused. An event type for each hall, asked about [together](#availability), works too.
- **The `location` people read, and the `capacity`, don't follow the resource.** Only the app knows that Hall B is at 12
  Mill Lane and holds 20, so it sends those along.
- `listEvents({ resourceId, from, to })` has what's on in one of them, for whoever can see
  [where those events are](#the-apps-rules). `listEventTypes({ resourceId })` has the event types that use it.

**A resource that's taken or closed is refused.** `book`, `createEvent`, `updateEvent` and `updateSeries` answer `TAKEN`
and save nothing. The refusal lists each date and resource, and its `reason` is `taken` or `closed`, so the app can try
another hall, or ask the host.

- **With `allowConflicts: true`, it's saved anyway**, and the answer lists the `overlaps`, each with the `forEventId` of
  the date it's in the way of. So an app can make the series, and then give those dates another hall.
- **Nobody can be asked about a date that's added later**, in a series with no end. When its resource is taken or closed
  then, the date is added without it, as Nylas does with a room. `series.extended` lists it in `missingResources`.
- An event that a host brings back needs its resources again, so it can be `TAKEN` too.
- **Someone who only books isn't told which resource it is, or why.** They get the dates that aren't open, and for a
  single event only that its time isn't. A host, a manager and the app's own server get all of it.

**`listBusyTimes({ resourceIds, from, to })` says when each one is taken or closed, and by what**, for all the halls in
one call. So a page can show each hall's day, or say which halls are free for a class and what's on in the others:

```ts
const { busyTimes } = await client.scheduling.listBusyTimes({ resourceIds: [hallA, hallB], from, to })
// [{ resourceId: hallA, startTime, endTime, reason: "taken", eventId, title: "Intermediate epee" },
//  { resourceId: hallB, startTime, endTime, reason: "closed", eventId: null, title: null }]
```

- **It's for members of the resources' organization**, as `getAvailability` is, and the app's own server. An event that
  someone can't see, or that [doesn't tell them where it is](#the-apps-rules), is in it with its times, and an `eventId`
  and `title` of `null`. So a hall that's taken never looks free, and nobody finds out what's in it from that.
- **They come by when they start**, and an event that uses two halls is in it once for each. What's going on at `from`
  is in it too. A request that waits for an answer takes a hall as well.
- **It comes in pages with a `cursor` when there's more than one call can read**, such as a year of 10 halls. `load` in
  the client and [`useBusyTimes`](hooks.md#the-hooks) get all of them, since a hall would look free on the missing ones.
- **It's about resources only.** Nobody learns why a person is busy. For when several resources are free together, or
  free with someone, [`getAvailability`](#of-people) works that out.

**Making, changing and deleting one is for server code only**, since the app always has a record of its own to go with
it: `createResource`, `updateResource` and `deleteResource`.

- `updateResource({ resourceId, scheduleId })` gives it other hours, or none with `null`. What's booked stays.
- **One that's in use can't be deleted.** While an event type that isn't archived, or a series or event that isn't over,
  has it, that's a `CONFLICT`. What's archived or over loses its link. To close a hall for good and still see what was
  in it, the app gives it a schedule without hours.
- A resource, and a location's schedule, belong to one organization. Naming another's is `INVALID_INPUT`.

## Booking

`book` takes one of these, and returns the `booking`, its `events` and its `key`:

| Input                                         | Books                                                                                     |
| --------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `{ eventTypeId, startTime }`                  | An open slot, with `hostId` or `attendeeIds` when the page used them                      |
| `{ eventId, startTime? }`                     | A place in an event that's already on the calendar, at the time the page showed           |
| `{ seriesId }`                                | A place in every date that's left, or in the series as a whole                            |
| `{ eventTypeId, startTime, recurrenceCount }` | An appointment that many times over, when the event type has a [`recurrence`](#repeating) |

- **`name` and `email`**: what someone types is used. For a signed-in person who types nothing, their provider fills it
  in. Someone without an account, or with an anonymous one, has to type both. Capitals in an address don't count.
- **`additionalFields`** has the answers to the app's own questions, each under a key of its own, such as
  `{ topic: "Pricing" }`. The name is Nylas's. One schema checks every booking, so a question that only some event types
  ask is optional, and `hooks.before.book` can require it for one of them. It's `null` for people who were invited.
- **One booking is one person, and takes one seat.** Who they bring is a question of the app's own, answered in
  `additionalFields`, since every app asks it differently: a number, names, or the ages of three children. An app that
  wants a seat for each of them [books each](#people-who-come-along).
- **`person`** books for someone else, as `{ userId }` or `{ name, email? }`, such as at a front desk. Only hosts,
  managers and server code can use it. Without an address, the app reaches them its own way, such as by a phone number
  in `additionalFields`. The booking is that person's, and the message's `actor` says who made it. Without it, a booking
  belongs to whoever is signed in, whatever name they type. Outside an organization, only server code can give a
  `userId`, since a host has no members to pick from.
- **`allowConflicts: true`** lets a host or manager [book over something else](#booking-over-a-conflict), or after
  hours.
- **`timeZone`** is where they are, so the app can show [their own time](#time-zones). The hooks fill in the browser's.
- **Booking a place in an event or a series sends the `startTime` that was on screen**, which the hooks do. When a host
  has moved it since, it's a `CONFLICT`, so nobody is booked for a time they haven't seen. Nylas and Cal.com ask for the
  start too. Moving to another date of a series does the same.
- **It's all or nothing.** When one date of several is taken, full or closed for signing up, nothing is booked, and the
  refusal lists those dates. `skipTaken: true` books the rest. Dates that someone signed in already has a place in stay
  as they are, and dates of a series that they can't see aren't part of it.
- **For an appointment that repeats, the first date has to be an open slot.** The later ones only need a host who's open
  and free then, so they can be past `availableDaysInFuture`.
- **Some dates of a series can need a host's yes while others don't.** The booking then sends both messages:
  `booking.requested` with the first kind, and `booking.confirmed` with the second.
- **Sending it twice books once.** A page that loses its connection can't tell whether the booking was made, so it sends
  it again. The hooks add a random `idempotencyKey` to each booking, and the same one again answers with the first
  booking. The same key for something else, such as Tuesday in place of Monday, is a `CONFLICT`. After a refusal, a key
  can be used again, for any time.

### Moving, changing and cancelling

| Call                           | For                                | Does                                                                                                                                                                                         |
| ------------------------------ | ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `rescheduleBooking`            | Whoever booked, hosts and managers | Moves one date: an appointment to another open slot, or a place to another date of the same series                                                                                           |
| `updateBooking`                | Whoever booked, hosts and managers | Corrects its `name`, `email`, `timeZone` or `additionalFields`                                                                                                                               |
| `cancelBooking`                | Whoever booked, hosts and managers | Gives up its place on every date that can still be cancelled, or [from one date on](#cancelling-the-rest). It's refused when it's too late for all of them. Cancelling again changes nothing |
| `cancelBookingEvent`           | Whoever booked, hosts and managers | Gives up its place on one date                                                                                                                                                               |
| `requestReschedule`            | Hosts and managers                 | [Asks whoever booked to move one date](#when-a-host-needs-another-time), and can propose a time                                                                                              |
| `updateEvent`                  | Hosts and managers                 | Changes anything about one event, for everyone in it                                                                                                                                         |
| `cancelEvent`                  | Hosts and managers                 | Cancels it for everyone, with an optional `reason`                                                                                                                                           |
| `updateSeries`, `cancelSeries` | The series' hosts, and managers    | The same for [every date that's ahead](#changing-a-series), or from one date on                                                                                                              |

- **Moving a booking never moves anyone else's.** If others booked the same event, they stay, and this booking joins or
  makes one at the new time.
- **People a host invited, or who came through `attendeeIds`, go with the event.** When only one person booked it,
  moving their booking moves the event with everyone in it, and cancelling it cancels the event. If its hosts already
  have an event of that type at the new time, they all join that one while there are seats for them, and the old event
  is cancelled. A group event stays on the calendar.
- `minimumRescheduleNotice` and `minimumCancellationNotice` set how long before the start whoever booked can still
  change it. With `disableRescheduling` or `disableCancelling`, they can't at all. Hosts and managers aren't held to any
  of these. After a host moves an event, or the series it's in, anyone in it can cancel until they say yes to the new
  time. In a series booked as a whole, that's when `updateSeries` moved it. When only one date moved, they say no to
  that date instead.
- `rescheduleBooking` only goes to a free time, unless a host or manager sends `allowConflicts`. A place in a series
  only moves to another date of the same series that the booking doesn't have yet, or it's a `CONFLICT`. The same move
  sent again changes nothing. The new date has to be one whoever booked could book now, so `canBook`, `opensAt`,
  `closesAt` and the seats count as they do for `book`. Someone who wants another event cancels and books that one. A
  series booked as a whole has no single dates to move.
- When all of a booking's dates are cancelled at once, the ones it's too late for stay, and the answer shows which.
- **Hosts and managers aren't held to `minimumBookingNotice`, `availableDaysInFuture`, `opensAt` or `closesAt`**, in
  `getAvailability`, `book` or `rescheduleBooking`, so a front desk can book someone who walks in. The host still has to
  be free, and a group event still needs room, unless they [book over it](#booking-over-a-conflict). An app that wants
  staff held to them refuses it in `hooks.before`.
- **A host can put something on top of their own events.** `createEvent`, `updateEvent` and `updateSeries` save it, and
  the answer lists the `overlaps`. Only [a resource that's taken or closed](#resources) is refused, unless they add
  `allowConflicts`.
- **A host of one date acts on that date only.** With several dates, their answer, move or cancellation covers the ones
  they host. The others stay as they are, and keep waiting under the same `requestId`. Correcting a booking needs the
  right to each of its dates.
- **A series' hosts are the ones its new dates get**, named when it was made. Only they and managers can change the
  series. They count as hosts of all its dates. In a series booked as a whole, only they and managers change what's
  about the series, let people in or take them off. A stand-in for one day doesn't.
- **A `reason` or a `comment` is always optional.** Moving, cancelling and declining take a `reason`, such as "Ada is
  ill", and so do `updateEvent` and `updateSeries` for any other change. Saying yes, no or maybe, proposing a time and
  asking for another one take a `comment`. Both are in the message, so the app's email can say it, and in
  [what the hooks return](hooks.md#notes). An app that wants a reason for every cancellation refuses one without it, in
  `hooks.before.cancelBooking`.
- A booking keeps its id when it moves, so what's attached to it stays.
- After an event starts, only who came and a booking's details can change, and hosts and managers can still add someone
  with `person`.

**One date of several can change by itself**, for whoever booked and for the host:

```ts
// An athlete books six weekly sessions with a trainer.
const { booking, events, key } = await client.scheduling.book({
  eventTypeId,
  startTime,
  recurrenceCount: 6,
  ...visitor
})

// The third moves to another open slot, and they're ill for the fifth. The other four stay as they are.
await client.scheduling.rescheduleBooking({
  bookingId: booking.id,
  key,
  eventId: events[2].id,
  startTime: nextThursday
})
await client.scheduling.cancelBookingEvent({ bookingId: booking.id, key, eventId: events[4].id, reason: "I'm ill" })
```

They stay with the same trainer. Once it's too late for the athlete to change a session, the trainer still can. Whether
a late cancellation costs something, or a missed session is made up, is for the app to decide.

**An event a host cancelled can come back**, with `updateEvent({ eventId, status: "scheduled", startTime })`, even after
the day it was for. A class that snow called off this morning can be held on Saturday, or next month, once there's a day
for it.

- Its [resources](#resources) have to be free and open again, as for a new event.
- Without the `status`, a new `startTime` on a cancelled event is a `CONFLICT`, so a page left open can't bring it back.
  Without a `startTime`, it comes back at the time it had, if that's still ahead. It's one date at a time.
- Whoever had a place or an invitation when it was cancelled has it again, on the same booking. For a series booked as a
  whole, it's whoever has joined or been invited and hasn't left, also when every date was cancelled.
- People who left by themselves, before it was cancelled or since, or were still waiting for a place or an answer,
  don't. Neither does someone who has been [removed](#removing-someone), or whom a host added by user id and who has
  left the organization. Giving up a whole booking also gives up the dates a host cancelled, and `cancelBookingEvent`
  gives up one of them. Neither is ever too late, whatever `minimumCancellationNotice` says.
- The app hears `event.updated`, and `event.rescheduled` as well when it's back at another time, with everyone to tell.
  Someone who can't make the new time can cancel, or say no to that date in a series booked as a whole.

### Booking over a conflict

Maya's hours end at 17:00. She still wants to give one student a private lesson at 19:00:

```ts
const { booking, overlaps } = await client.scheduling.book({
  eventTypeId,
  startTime: "2027-03-02T19:00:00Z",
  person: { name: "Sam Reyes", email: "sam@client.example" },
  allowConflicts: true
})
```

- **It goes past everything that would close that time**: the host's hours and the event type's own, breaks, either
  [`maxPerDay`](#how-many-a-day), events they already have, times from `getBusyTimes`, and a [resource](#resources) or a
  location that's taken or closed. The answer lists the `overlaps`.
- **It goes past the seats too.** `book({ eventId, person, allowConflicts: true })` adds someone to an event that's
  full, up to `peoplePerEvent`. They get a place whoever is waiting, and nobody else gets in until there's room again.
  Someone who's on the waitlist already is [promoted](#promoting-someone) instead.
- **A host can do this in their own calendar, and a manager in anyone's.** `hostId` says whose, or it's the caller's
  own. When a host books it, the others who attend still have to be free, and so do the people in `attendeeIds`. For a
  group event, it's for its hosts and managers.
- **Without it, the same time is `TAKEN`, and a full event `FULL`.** So a page can ask "This class is full. Add them
  anyway?" and send it again. From anyone else, `allowConflicts` is `FORBIDDEN`.
- `rescheduleBooking` takes it as well. The name is Cal.com's.

### People who come along

Sam signs up for a class and brings two children. Scheduling keeps what the app's form asked, and doesn't read it:

```ts
await client.scheduling.book({ eventId, name, email, additionalFields: { bringing: ["Kim, 9", "Lee, 11"] } })
```

That's one booking and one seat. When each child needs a seat, the app's server books one for each:

```ts
for (const name of ["Sam Reyes", "Kim Reyes", "Lee Reyes"]) {
  await app.api.scheduling.book({ eventId, person: { name, email: "sam@client.example" } })
}
```

Each is then a person of their own, with their own place, link and attendance, and can cancel alone. They're separate
bookings, so when two seats are left the third is `FULL`, and the app decides whether to keep the other two.

### Cancelling the rest

An athlete who stops after the third of ten sessions cancels the other seven at once, with the fourth as the
`fromEventId`:

```ts
await client.scheduling.cancelBooking({ bookingId: booking.id, key, fromEventId: events[3].id })
```

- **The dates before it stay**, with who came to them. "Later" goes by the calendar, as it does for
  [a series](#changing-a-series).
- **A session that only they booked is cancelled**, so the trainer is free again at that time.
- **A group event goes on without them.** Each date stays on the calendar, and their place goes to whoever is waiting.
- The trainer hears it once: one `booking.cancelled`, with all seven `events`.
- Nobody can give up part of a series booked as a whole, so there a `fromEventId` is a `CONFLICT`.

### When a host needs another time

A host can move a call, and everyone hears about it. To ask first, they use `requestReschedule`, with the same answers
as someone who's invited:

| The host's `answer`            | The old time    | Whoever booked                                                                           |
| ------------------------------ | --------------- | ---------------------------------------------------------------------------------------- |
| `maybe`: they'd rather move it | Stays booked    | Takes the proposed time, picks another open slot, or keeps the old time                  |
| `no`: they can't make it       | Is free at once | Takes the proposed time or picks another open slot. If they never do, it stays cancelled |

```ts
await client.scheduling.requestReschedule({
  bookingId,
  eventId,
  answer: "no",
  proposedTime: { startTime: "2027-01-06T14:00:00Z" },
  comment: "I'm at the dentist that morning"
})
```

- **`proposedTime` and `comment` are optional.** Whoever booked sees both with their booking, and keeps the same booking
  and `key` whatever happens.
- **They move it with `rescheduleBooking`**, to the proposed time or any open slot, whatever `minimumRescheduleNotice`
  says. To keep the old time after a `maybe`, they answer `yes` with `answerBookingEvent`. Doing nothing keeps it too.
- **The proposed time isn't held.** Its hosts and resources have to be free then, when it's proposed and when it's
  taken, or it's `TAKEN`. It can be outside their hours, since a host chose it.
- With `requiresConfirmation`, the proposed time is confirmed at once, and another slot is a request, as for any move.
  Before a host has confirmed a request, they can ask too: a `maybe` leaves it waiting, and a `no` declines it.
- A new answer replaces the last one, and `yes` takes back a `maybe`. After a `no`, only another `no` can, such as with
  a different time. The host calls the whole thing off with `cancelBookingEvent`.
- When several hosts attend, a `no` from one of them is enough. In a round robin, [swapping the host](#who-hosts) may
  mean nobody has to move.
- **It's for a time that one person booked.** For a group event, or anything else with a `capacity`, it's a `CONFLICT`.
  The host moves or cancels that date, and everyone hears about it.

### People without an account

Each booking has a random `key`, which stands in for a sign-in. The app puts it in the link it emails, after a `#`,
which browsers don't send to a server or keep in its logs.

- `book` returns the `key` to the page that booked, except when a host or manager booked for someone else. After that,
  only `getBookingKeys({ bookingIds })` gives it, to server code. It takes up to 100, so the links for a group event of
  40 are one call.
- Anyone with the key can act for that person, as with any link that manages a booking.
- Changing a booking's `email` gives it a new key, so a link sent to a wrong address stops working. The answer has the
  new one when the caller used the old one. An app whose links look the key up when they're opened, such as a short
  link, turns those off itself when a `booking.updated` has `email` in `changed`.
- Someone who signs in with the same address, verified by their provider, can manage the booking without the key, and
  finds it among their own bookings and events. Colleagues who look for [a time when they're free](#of-people) see that
  they're busy then. `moveUser` moves an anonymous account's bookings to the one they sign up with.
- **An address alone never closes a host's open slots.** Anyone can type a host's address, and one script could close
  them all. Only what the host booked or hosts with their account closes them.
- **Nobody checks the address someone types**, so nothing is ever looked up by an address that isn't verified. Someone
  without an account who books twice has two places, and no answer tells a stranger what that address has booked.
- **Every app with something public should limit how fast one visitor can book**, in `hooks.before.book`, which gets the
  `request`. Without it, one script can take every open slot, and the app's emails can be aimed at a stranger.
- **Every app that sends emails should also limit `invite`, `inviteToSeries`, `updateBooking`, `rescheduleBooking`,
  `requestReschedule`, `updateEvent` and `updateSeries`**, in their `hooks.before`, public or not. Each can send to an
  address someone typed.
- When `getBusyTimes` calls another service, limit `getAvailability` too, since anyone can ask for a public event type's
  slots.

## When a host has to confirm

With `requiresConfirmation`, a booking is `pending` until a host confirms or declines it, and the time and seat are held
meanwhile. One that a host or manager makes with `person` is confirmed at once, since they've agreed by making it.

- `answerRequest({ bookingId, requestId, status, reason? })` is for the event's hosts and managers, with a `status` of
  `confirmed` or `declined`. The booking has a new `requestId` each time it asks, and an earlier one is a `CONFLICT`, so
  nobody confirms a time from a page they left open. A new one is about every date of the booking that's still waiting,
  and so is the answer, for the dates that host has. Once none of those is waiting, the same answer to the same
  `requestId` again succeeds and changes nothing, and a different one is a `CONFLICT`. `requestId` is `null` when
  nothing is waiting for one.
- **A request waits until the start**, and is then declined, by the rule [`noAnswer`](#who-or-what-ended-it). An app
  that doesn't want to hold a time that long sets `confirmWithin`, such as `1440` for a day.
- **It ends at that moment, not when the timer gets to it.** The time is open again at once, and a later answer is
  `CLOSED`. A place held from the waitlist ends the same way.
- **When a host, a manager or the app's server code moves it, it's confirmed at once**, as in Cal.com, also when nobody
  had answered yet. Whoever picks the new time has agreed to it. The same goes for a new time that a host gives the
  event itself, with `updateEvent`.
- When whoever booked moves it, it's a request again, and the old time is given up. **Moving one date of several asks
  about it, along with any others still waiting.** A no gives up those, and never a date that was already confirmed.
  Each date keeps its own `confirmWithin`, and one that runs out is declined alone.
- **Approvals or a payment can decide instead.** A small feature in the app listens for one and answers the other:

  ```ts
  // Core passes messages on without their types, so each one is named here.
  const onBooking: EventHandler = ({ data }) => follow((data as SchedulingEventData["booking.requested"]).booking.id)

  export const appointmentApproval = defineFeature({
    id: "appointmentApproval",
    on: {
      scheduling: {
        "booking.requested": onBooking,
        "booking.confirmed": onBooking,
        "booking.declined": onBooking,
        "booking.cancelled": onBooking,
        "booking.rescheduleRequested": onBooking
      },
      workflows: {
        "run.approved": ({ data }) => answerFor((data as WorkflowsEventData["run.approved"]).run, "confirmed"),
        "run.rejected": ({ data }) => answerFor((data as WorkflowsEventData["run.rejected"]).run, "declined")
      }
    }
  })

  // Reads the booking again, since a message can come late.
  const follow = async (bookingId: string) => {
    const { booking } = await app.api.scheduling.getBooking({ bookingId })
    const record = { subjectType: "scheduling.booking", subjectId: bookingId, flow: "appointment" } as const
    if (booking.requestId === null) {
      // It's gone or already answered, so nobody is asked any more.
      const { run } = await app.api.workflows.getLatest(record)
      if (run?.state === "running") {
        await app.api.workflows.cancel({ runId: run.id })
      }
      return
    }
    // When they moved it, the run that's open starts over for the new time.
    const asking = { ...record, version: booking.requestId }
    const { runs } = await app.api.workflows.changed(asking)
    if (runs.length === 0) {
      await app.api.workflows.start(asking)
    }
  }

  // Approvals has runs for other records too, and the booking may have moved or been cancelled since.
  const answerFor = async (
    { subjectType, subjectId, version }: WorkflowsEventData["run.approved"]["run"],
    status: "confirmed" | "declined"
  ) => {
    if (subjectType !== "scheduling.booking" || !version) {
      return
    }
    const { booking } = await app.api.scheduling.getBooking({ bookingId: subjectId })
    if (booking.requestId === version) {
      await app.api.scheduling.answerRequest({ bookingId: subjectId, requestId: version, status })
    }
  }
  ```

  The event's hosts and managers can still answer too. When only the approval or the payment should count, the app
  refuses them in `hooks.before.answerRequest`. It also refuses their `person` in `hooks.before.book`, and their moves
  in `hooks.before.rescheduleBooking` and `hooks.before.updateEvent`, since those are confirmed at once. The app's own
  server code has no `actor` in any of them.

  An app with group events also follows `event.cancelled`, `series.cancelled` and `series.updated`, for each booking
  they're about. `booking.requested` is sent again each time a move needs confirming.

## Repeating

`recurrence` makes a series. It's a rule in the standard format that calendars use,
[`RRULE`](https://www.rfc-editor.org/rfc/rfc5545#section-3.3.10), as in Google Calendar and Nylas:

| It repeats                                   | `recurrence`                                    |
| -------------------------------------------- | ----------------------------------------------- |
| On Tuesdays and Thursdays, 16 times          | `FREQ=WEEKLY;BYDAY=TU,TH;COUNT=16`              |
| On Monday, Wednesday and Friday, with no end | `FREQ=WEEKLY;BYDAY=MO,WE,FR`                    |
| Every 2 weeks, until 1 June                  | `FREQ=WEEKLY;INTERVAL=2;UNTIL=20270601`         |
| On the 2nd Tuesday of each month, 6 times    | `FREQ=MONTHLY;BYDAY=2TU;COUNT=6`                |
| On the last weekday of each month            | `FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1` |

- **The rule says which days. `startTime`, `timeZone` and `durationMinutes` say when on each day.** So a rule with
  `DTSTART` or a time in it, such as `FREQ=HOURLY` or `BYHOUR`, is refused. So is one with both `COUNT` and `UNTIL`,
  which the standard doesn't allow, and a `startTime` that isn't on one of the rule's days.
- **On an event type, it says how someone's own appointments repeat**, such as `FREQ=WEEKLY`, without a `COUNT` or an
  `UNTIL`. Whoever books only says how many, with a `recurrenceCount` up to `maxOccurrences`, as in Cal.com. So a
  trainer who allows 6 weekly sessions never gets 6 yearly ones.
- **Each date is an event of its own**, with its own attendees and hosts.
- **Without `COUNT` or `UNTIL`, it goes on.** A year of dates is on the calendar at any time, or what the app sets as
  `daysPlannedAhead`, and the rest are added as time passes. One that starts later than that has only its first date
  until then. The next date is always there, however far ahead it is, so a series that goes on never looks like it's
  over.
- **It keeps its local time.** A class at 18:00 in London stays at 18:00 when the clocks change. An appointment that
  repeats keeps the local time of its host's schedule, or the first host's when there are several.
- **A date that doesn't exist is skipped**, as the standard says, such as the 31st in April, or 1:30 on the night the
  clocks jump from 1:00 to 2:00.

### Days to leave out

`excludedDates` has the days nothing is held, such as holidays:

```ts
await client.scheduling.createEvent({
  title: "Beginner epee",
  startTime: "2027-11-02T18:00",
  timeZone: "Europe/London",
  durationMinutes: 60,
  recurrence: "FREQ=WEEKLY;COUNT=10",
  excludedDates: ["2027-12-21", "2027-12-28"]
})
```

- **It never gets those dates**, so nobody books them, and nobody hears that one was cancelled. With no end, they stay
  out as later dates are added.
- **They still count towards a `COUNT`**, as `EXDATE` does in the standard, so this one has 8 dates. With an `UNTIL`,
  the end stays where it is.
- **A day it wouldn't have been on changes nothing.** An app can send the club's whole list of holidays each time.
- **The first date can't be left out**, since the series starts there.
- **They're set when it's made.** To take out a date later, a host cancels it, and everyone in it hears of that.
- **When the series moves to another day, each gap moves with the dates around it.** A day after its last date so far
  stays as it is, so next Christmas is still left out.
- The app keeps its own list of holidays. Scheduling has none, since they differ for each country and club.

### Dates before it's saved

`previewDates` gives a rule's next dates, so a form can show them while someone is still picking. It's a plain function,
from `@better-apps/scheduling` or `@better-apps/scheduling/client`, and it asks nothing of the server:

```ts
import { previewDates } from "@better-apps/scheduling/client"

const dates = previewDates({
  recurrence: "FREQ=WEEKLY;BYDAY=TU,TH",
  startTime: "2027-01-12T18:00",
  timeZone: "Europe/London",
  excludedDates: ["2027-01-19"],
  limit: 4
})
// 12, 14, 21 and 26 January at 18:00 in London, each as a `Date`
```

- **They're the dates that `createEvent` puts on the calendar** for the same `recurrence`, `startTime`, `timeZone` and
  `excludedDates`, since both work them out with the same code.
- **It gives up to 10**, or as many as `limit` says. A rule that ends sooner has fewer.
- **What `createEvent` refuses about a rule, this does too**, with the same `INVALID_INPUT` and `issues`, such as a
  `startTime` that isn't on one of its days. So a form shows the `message` of what it throws.
- **It doesn't know who's free, what time it is now, or the app's own limits.** Those are checked when it's saved.
- **For an appointment that repeats**, give it the event type's `recurrence`, the slot's `startTime`, the time zone of
  the host's schedule, and how many someone books as the `limit`.
- It adds about 63 kB to a page after compression, which is what it takes to work out any rule. A page that doesn't use
  it loads none of that.

### Changing a series

**One date changes at the event, and all of them at the series.** `updateEvent`, `cancelEvent` and `invite` only ever
reach one date. `updateSeries`, `cancelSeries` and `inviteToSeries` take a `seriesId`, and reach every date that's still
ahead. With a `fromEventId`, they reach that date and every later one, like "This and following events" in Google
Calendar.

- **Later means later on the calendar**, wherever a date was first planned.
- **A date that has started isn't reached.** With none ahead, or with a `fromEventId` that has started, it's `CLOSED`.
- **A new `startTime` moves the series.** It's the new start of the first date that moves, which is the first one it
  reaches that wasn't cancelled or moved alone. The others move by as many days, and get the same time of day. So a
  class on Tuesdays and Thursdays can go to Mondays and Wednesdays, with everyone in it, and its `recurrence` follows. A
  rule that goes by the month or the year keeps its days, so there only the time can change. The dates that move take
  the series' `timeZone` too. One that moves to 1:30 is at 2:30 on the night the clocks jump from 1:00 to 2:00, so
  nobody loses their place.
- **A `recurrence` changes when it ends**, with another `COUNT` or `UNTIL`, or with neither, for the whole series.
  `COUNT` counts from the series' `startTime`, as in the standard. A new `startTime` or `timeZone` in the same call
  starts the rule over at the first date it reaches, and `COUNT` then counts from there. So does sending both as they
  are. Dates that are past the new end are cancelled, and new ones are put on the calendar.
- **An appointment that repeats has no new end.** Whoever booked said how many, so `updateSeries` refuses a `recurrence`
  for it.
- **Any other pattern is a new series**, as in Nylas, such as from Tuesdays and Thursdays to Mondays and Fridays. In
  `updateSeries`, other days or another interval are `INVALID_INPUT`. The host ends this one with `cancelSeries` and a
  `fromEventId`, makes the new one, and [adds everyone to it](#adding-people-to-a-series).
- **A date that was changed or cancelled on its own is left alone** where they differ. One that someone moved stays
  where it is, and one that was cancelled for snow stays cancelled. If someone moved the 4 March class to a bigger room,
  a new title still reaches it, and new `resourceIds` don't. Once it's back in the series' own room, they do again.
- **`resourcesByDate` gives some of the dates it reaches [another room](#resources)**, new ones included, in the same
  change.
- **`cancelSeries` reaches those dates as well**, also when someone moved them or is still picking another time.
- **The answer's `overlaps` has what this change put on top of something else**: other events of its hosts, and two
  dates of the series itself. An overlap that was there before isn't in it.
- **Each date keeps its `originalStartTime`**, the start that the rule gave it, as in Nylas. When only that date moves,
  it stays, so a page can show "moved from Tuesday". When the series moves, it moves with it.
- **`cancelSeries` ends the rule** on the day before the first date it reaches, with an `UNTIL` in its `recurrence` in
  place of any `COUNT`, so no more dates are added. A series is `cancelled` once every one of its dates is, and
  `scheduled` again when one comes back or is added.
- **Someone who gives up their whole booking leaves the cancelled dates as well.** When a host brings one of those back,
  they aren't in it.

### Dates that follow no rule

Some series have dates no rule describes, such as 5, 12 and 20 March and 2 April. A host makes it with the closest rule,
and then moves or cancels the dates that differ:

```ts
// The rule gives four Fridays: 5, 12, 19 and 26 March.
const { seriesId } = await client.scheduling.createEvent({
  title: "Glazing course",
  startTime: "2027-03-05T18:00",
  timeZone: "Europe/London",
  durationMinutes: 90,
  recurrence: "FREQ=WEEKLY;COUNT=4"
})
const { events } = await client.scheduling.listEvents({ seriesId })

// The third is on a Saturday morning, and the last a week later.
await client.scheduling.updateEvent({ eventId: events[2].id, startTime: "2027-03-20T10:00" })
await client.scheduling.updateEvent({ eventId: events[3].id, startTime: "2027-04-02T18:00" })
```

It's still one series, so people can sign up for all of it at once, and it has one list of attendees. Nobody is told
about a date that moves before anyone has signed up.

### Adding people to a series

`addSeriesAttendees({ seriesId, people })` gives everyone in a list a place. Who's in the list is up to the app: last
month's class, everyone who paid, or a spreadsheet. A studio that makes a new class each month brings January's along:

```ts
const { seriesId } = await client.scheduling.createEvent({
  title: "Beginner pottery, February",
  startTime: "2027-02-02T18:00",
  timeZone: "Europe/London",
  recurrence: "FREQ=WEEKLY;BYDAY=TU;COUNT=4",
  bookedAsWhole: true,
  capacity: 12,
  opensAt: "2027-01-25T09:00:00Z"
})
const { attendees } = await client.scheduling.listSeriesAttendees({ seriesId: january, status: "confirmed" })
const { bookings, alreadyIn, noRoom } = await client.scheduling.addSeriesAttendees({
  seriesId,
  people: attendees.map(({ userId, name, email }) => (userId === null ? { name, email } : { userId }))
})
```

- **Each of `people` is what `person` is in [`book`](#booking)**: `{ userId }` or `{ name, email? }`, with a `timeZone`
  and `additionalFields` when the app has them. Without `additionalFields` they're `null`, as for someone who was
  invited.
- **They have a place at once**, and someone who can't come cancels. Each gets a booking with its own `key` and sends
  the same `booking.confirmed` as any other, so the app's email for it works here too. An app that wants a yes first
  [invites them](#invitations-and-answers) instead.
- **Hosts can do this before sign-up opens**, since `opensAt` doesn't hold for them. So nobody new gets there first.
- **With fewer seats than people, places go in the order of the list.** `noRoom` has the others, as they were sent, and
  nothing is booked for them, so the host decides.
- **It can be sent again**, and adds only those who aren't in the series. `alreadyIn` has the others, who aren't told
  twice. That includes whoever was invited and hasn't said yes, or waits for a host's yes, and they stay as they are. To
  give one of them a place, a host sends `book({ seriesId, person })`.
- **It works for both kinds of series.** By the date, each person gets a place on every date that's ahead, and `noRoom`
  has whoever doesn't fit on all of them.
- A longer list than [fits in one change](#big-changes) is `INVALID_INPUT`. The hooks send it in groups.

## Seats

**`capacity`** is the most people an event takes.

- **An event type has none unless it's set.** A time is then for one booking, and the people a host invites come along.
  With a capacity, such as 5 for office hours, other people can book the same time until it's full.
- **Clearing an event type's capacity makes each time one booking's again.** Whoever is in an event already stays, and
  nobody else can book that time. Its host can still [invite](#invitations-and-answers) people to it.
- **An event a host makes takes up to 1,000 people**, or the app's own `peoplePerEvent`, unless it says fewer.
- With a capacity, everyone who's coming takes a seat, one for each booking.
- When it drops below who's coming, nobody loses their place, and nobody new gets in until there's room. Only a host or
  manager can go over it, by [promoting someone](#promoting-someone) from the waitlist or
  [adding them anyway](#booking-over-a-conflict).

**There's no setting for the fewest people.** What happens to an event that's too small differs in every app, and a
[reminder](#settings) is all it needs to decide. This one is a day before, for the hosts, and the app keeps the number
in the event's own `metadata`:

```ts
export const smallClasses = defineFeature({
  id: "smallClasses",
  on: {
    scheduling: {
      "event.reminder": async ({ data }) => {
        const { event, reminder } = data as SchedulingEventData["event.reminder"]
        if (reminder.minutesBeforeEvent === 1440 && event.coming < (event.metadata?.fewest ?? 0)) {
          await app.api.scheduling.cancelEvent({ eventId: event.id, reason: "Too few people signed up" })
        }
      }
    }
  }
})
```

Everyone in it hears of it from `event.cancelled`, with that reason. For a series booked as a whole, the app calls
`cancelSeries` when the first date's reminder comes.

## A series booked as a whole

Some series are a course: people sign up for all of it, and nobody can take a single date. `bookedAsWhole: true` on an
event that repeats does that. It's chosen when the series is made, and can't be changed after.

|                       | By the date (the default)                                   | As a whole                                                           |
| --------------------- | ----------------------------------------------------------- | -------------------------------------------------------------------- |
| **Sign up for**       | One date, or all that are left                              | The series. Booking a single date is refused                         |
| **Seats**             | Each date has its own                                       | One set for the series                                               |
| **Waitlist**          | One for each date that's full                               | One for the series. A place that opens covers every date that's left |
| **Cancelling**        | One date, or all of them                                    | The series                                                           |
| **Dates added later** | Don't have them. `series.extended` lets the app invite them | Have everyone in the series                                          |

- Booking ends when the first date starts. A later `closesAt` lets people join a series that's under way, for the dates
  that are left. Hosts and managers can add someone until the last date starts.
- Once it's under way, the start means its next date, for leaving, answering and confirming. Leaving gives up the dates
  that are left.
- Someone who can't make one date says so with `answerBookingEvent({ bookingId, eventId, answer: "no" })`, also when
  they booked, until that date starts and whatever `minimumCancellationNotice` says. They keep their place in the
  series, and the host sees it.
- **A request to join is for the series**, so a host answers it once. Moving the series, or one date of it, answers no
  requests. When the series has no date left ahead, whoever still waits is told it's cancelled.
- **Someone who's in it already keeps their booking** when they sign up again.
- **Some settings belong to the series**, so only `updateSeries` changes them, for all of it: `capacity`, `waitlist`,
  `isPublic`, `opensAt`, `closesAt`, `minimumBookingNotice`, `requiresConfirmation`, `confirmWithin`,
  `minimumCancellationNotice` and `disableCancelling`. In `updateEvent`, or with a `fromEventId`, they're
  `INVALID_INPUT`.
- **A class that runs again each month is a series a month**, so each month has its own seats and its own waitlist. One
  call [adds everyone to the next](#adding-people-to-a-series).
- A weekly meeting with the same people works the same way: make it `bookedAsWhole`, and invite them once.

### Only people a host lets in

People join a class such as "Beginner epee" for the season, and then it's closed to others. Whoever is in it keeps their
place:

- **Once it has filled, a host closes sign-up** with `updateSeries({ seriesId, closesAt: new Date() })`. People already
  on its waitlist can still get in. A host can still add someone with `book({ seriesId, person })`, or ask them with
  `inviteToSeries`.
- **To choose who gets in, set `requiresConfirmation`.** People ask to join, and a host says yes or no.
- **A rule of the app's own goes in [`canBook`](#the-apps-rules)**, such as who paid for the season. It doesn't hold for
  hosts, or for people they invited.

One event works the same way, with `updateEvent`, `book({ eventId, person })` and `invite`.

### An event of several days

A three-day workshop is one event a day, booked as a whole. A host can still move or cancel a single day, and everyone
keeps their place in the others:

```ts
const { seriesId } = await client.scheduling.createEvent({
  title: "Wheel-throwing workshop",
  startTime: "2027-03-05T09:00",
  timeZone: "Europe/London",
  durationMinutes: 480,
  recurrence: "FREQ=DAILY;COUNT=3",
  bookedAsWhole: true
})
const { events } = await client.scheduling.listEvents({ seriesId })

// Saturday is only the afternoon, and Sunday is off.
await client.scheduling.updateEvent({ eventId: events[1].id, startTime: "2027-03-06T13:00", durationMinutes: 240 })
await client.scheduling.cancelEvent({ eventId: events[2].id, reason: "The kiln broke" })
```

One event can also last several days, up to 14, such as a retreat that goes on overnight. It moves and cancels as one,
since it has no days of its own.

## Waitlist

An event a host makes can have a waitlist: `waitlist: { size, mustConfirm, confirmWithin, closeBefore }`. There's none
until it's set, since the app has to tell people when they get a place. On a
[series booked as a whole](#a-series-booked-as-a-whole), it's one waitlist for the series.

| Field           | Sets                                                                                       | By default |
| --------------- | ------------------------------------------------------------------------------------------ | ---------- |
| `size`          | How many people can wait                                                                   | `1000`     |
| `mustConfirm`   | Whether someone has to confirm a place before it's theirs. Without it, they get it at once | `false`    |
| `confirmWithin` | How long they have to confirm it                                                           | `10`       |
| `closeBefore`   | How long before the start the waitlist closes                                              | `60`       |

**Joining.** `book({ eventId, waitlist: true })` takes a place if there is one, and joins the waitlist if not. Without
it, a full event is `FULL`, so nobody waits without asking to. With the `seriesId` of a series booked by the date,
someone gets the dates that have room and waits for the ones that are full.

**Who's next.** When places open, because someone leaves, or a host raises `capacity`:

- They go to whoever joined first.
- **Nobody slips past.** The place is passed on in the same change that opened it, and a new booking can't take one
  while someone is waiting.
- When a host has to confirm bookings, the next person's place becomes a request.

**With `mustConfirm`, they're asked first**, so nobody ends up in an event they had forgotten. The place is held for
`confirmWithin`, which is 10 minutes unless the event sets another, and nobody else can book it meanwhile. They confirm
by answering `yes` with `answerInvitation`, or `answerBookingEvent` for one date. If they answer `no`, or don't in time,
they leave the waitlist and the next person is asked. When a host has to confirm bookings as well, that `yes` makes it a
request.

- The app asks them from `waitlist.offered`, which has the `answerBy`, and tells someone who missed it from
  `waitlist.expired`.
- Ten minutes is short for someone who's asleep. An event that's days away can give people longer, such as
  `confirmWithin: 720`.

**The waitlist closes `closeBefore` the start**, so nobody is put in an event that's about to begin. With `mustConfirm`,
`closeBefore: 0` keeps it open until the start. For a series booked as a whole, the start is its first date, or
`closesAt` when that's later. Places that are held end then too. Whoever is still waiting is told, and any place left
goes to whoever books it.

- Waiting takes no seat and keeps nobody busy.
- Once the waitlist has closed, asking to wait for a full event is `CLOSED`. Without `waitlist: true` it's `FULL`, as
  always.
- An offer takes a `yes` or a `no`. Someone who was invited can still answer `maybe` or propose another time, which
  gives the place back and leaves them invited.
- Someone who was invited needs no host's yes when it's their turn, since a host already asked them to come. While they
  wait, another `yes` only saves their comment.
- Someone can get a place in a series booked as a whole after some of its dates have started. They have the dates that
  are left, and the earlier ones show as `cancelled` for them.
- `waitlist: null` ends it, and everyone still on it is told. If a host opens it again before that has gone out, whoever
  hasn't been told stays on it.
- Someone can leave the waitlist at any time, with `cancelBooking`. A place that came from it can be given up even after
  `minimumCancellationNotice`.
- `closesAt` stops new people joining. Those already waiting can still get in until the waitlist closes.
- When the event moves, the waitlist moves with it. When it's cancelled, so are the bookings waiting for it.
- Someone waiting sees their own position. Hosts and managers see who's waiting, with `listAttendees`, and others only
  how many.

### Promoting someone

A host or manager can give someone a place by hand, as in Cal.com, whoever is ahead of them and also when it's full:

| Call                                          | Gives them a place on                                                     |
| --------------------------------------------- | ------------------------------------------------------------------------- |
| `promoteBookingEvent({ bookingId, eventId })` | One date                                                                  |
| `promoteBooking({ bookingId })`               | Every date they're waiting for, or the series when it's booked as a whole |

- **They have it at once.** Nobody has to confirm anything, and the app hears `booking.confirmed` with
  `fromWaitlist: true`.
- It can take an event over its `capacity`, up to `peoplePerEvent`. Nobody else gets in until there's room again.
- It works until the waitlist closes. After that, a host adds someone with `person`, and with `allowConflicts` when it's
  full.
- Promoting someone who already has the place changes nothing. For someone who isn't waiting, it's a `CONFLICT`.

## Invitations and answers

`invite({ eventId, people, comment? })` adds people to one date: `{ userId }`, or `{ name?, email }`. Each one gets a
booking with its own `key`, so someone without an account can answer from a link. `answerInvitation` takes `yes`, `no`
or `maybe`.

- **`inviteToSeries({ seriesId, people })`** gives each person one booking for every date that's ahead, and one message.
  They answer for all of them with `answerInvitation`, or for one with `answerBookingEvent`. It's only about the dates
  they aren't in yet, and don't host. `alreadyIn` has whoever that leaves nothing for.
- **A host can add a `comment`**, such as "Bring an apron", for everyone in that call. It's in each `attendee.invited`,
  so the app's email can say it, and in their booking as its `invitationComment`.
- **The answer has who was `alreadyIn`**, so a host who pastes 40 addresses sees that 3 of them had a place or an
  invitation before. Those three aren't told again.
- For a series booked as a whole, an invitation is always for the series. So `invite` on one of its dates is a
  `CONFLICT`, and `inviteToSeries` takes no `fromEventId`.
- **An invitation doesn't make an event private to the people invited.** Without `isPublic`, everyone in the
  organization can still see it and join it. For meetings only the invited should know about,
  [the app says so in `canView`](#the-apps-rules). Whoever is in an event sees it, whatever `canView` says, and someone
  a host added by user id does [while they're a member](#the-apps-rules).
- **Booking is a yes.** Someone who books never has to answer as well. Someone who booked a place by the date can't
  answer `no` to it. They cancel it, so `minimumCancellationNotice` counts.
- **Any answer can have a `comment`**, such as "I'll be ten minutes late" or "I can't do mornings", as in Google
  Calendar and Outlook. Hosts and managers see it next to the answer, and other attendees don't. A new answer replaces
  it.
- **Someone who was invited can propose another time**, with `proposedTime: { startTime, endTime? }` on a `maybe` or a
  `no`. Without an `endTime`, it's as long as the event. Hosts and managers see it with the answer.
  - **Nothing moves by itself.** A host who likes the time moves the event there with `updateEvent`, and everyone keeps
    their place. A host who doesn't leaves the event as it is.
  - It's always about one date. For an invitation to several, it goes with `answerBookingEvent`.
  - A new answer replaces it. When the event moves, every proposed time is taken off, and whoever proposed one answers
    again for the new time.
  - Someone who booked a slot doesn't need it. They [move their booking](#moving-changing-and-cancelling).
- **Only a yes takes a seat.** So an app can invite 40 people to 12 seats, and the 13th yes is `FULL`.
- Someone who was invited can change their answer until it starts, whatever `minimumCancellationNotice` says, which is
  for people who booked.
- When a host moves an event, earlier answers stay, and each attendee's `answeredBefore` says that theirs was about the
  old time, so the app can ask again.

## Who or what ended it

**A cancellation says who did it, as in Cal.com**, and the app decides what to call them. `endedBy` is on everything
that was cancelled or declined, and in its message:

| Who                                            | `endedBy`                                                | An app can write                 |
| ---------------------------------------------- | -------------------------------------------------------- | -------------------------------- |
| Sam, who booked without an account             | `{ type: "attendee", userId: null, name: "Sam Reyes" }`  | "Sam cancelled"                  |
| Sam, signed in                                 | `{ type: "attendee", userId: "sam", name: "Sam Reyes" }` | "Sam cancelled"                  |
| Maya, who hosts it                             | `{ type: "user", userId: "maya", name: "Maya Chen" }`    | "Maya cancelled"                 |
| Priya, at the front desk                       | `{ type: "user", userId: "priya", name: "Priya Shah" }`  | "The studio cancelled"           |
| The app's server code, such as after a payment | `{ type: "app" }`                                        | "Your payment didn't go through" |
| Nobody. A rule did                             | `{ type: "system", rule: "noAnswer" }`                   | "Nobody confirmed it in time"    |

- **`attendee` is whoever booked, or was invited**, and answers for their own place. So someone without an account needs
  no `userId`, and their name is the one on the booking.
- **`user` is anyone else who's signed in.** The app looks for the `userId` in the event's `hosts` to tell a host from
  the front desk.
- What isn't shown here is `null`: `endedBy` always has a `type`, `userId`, `name` and `rule`.
- **Someone who isn't a host or manager sees a `user` by name only when they host it.** For anyone else, `userId` and
  `name` are `null`, so the front desk's names stay inside. Messages go to the app's server, and have them all.
- `reason` is separate. It's what someone typed, so it's `null` when a rule did it.
- **A move says who moved it in the same way**, as `rescheduledBy` in its message.

### What ends by itself

These four rules are the only ones that end something nobody cancelled:

| `rule`           | Ends                                                              | When                                                                                               | It becomes                                | Message                                  |
| ---------------- | ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ----------------------------------------- | ---------------------------------------- |
| `noAnswer`       | A [request](#when-a-host-has-to-confirm) no host answered         | The start, or `confirmWithin` after it was made when that's set and sooner                         | `declined`                                | `booking.declined`                       |
| `notConfirmed`   | A place from the [waitlist](#waitlist) that was offered           | The waitlist's own `confirmWithin` after the offer, 10 minutes by default. Only with `mustConfirm` | `cancelled`, and the next person is asked | `waitlist.expired`                       |
| `waitlistClosed` | Everyone still waiting, and places that are held                  | `closeBefore` the start, an hour by default                                                        | `cancelled`                               | `waitlist.expired`, one for each booking |
| `removed`        | The places of someone whose data was [removed](#removing-someone) | When the app's server removes them                                                                 | `cancelled`, and the next person gets it  | `booking.cancelled`, without who it was  |

- **Each message has everyone to tell.** `booking.declined` and `booking.cancelled` have whoever booked in `people`, and
  `waitlist.expired` has them in the `booking`. The events have the `hosts`.
- **It's over at that moment**, for everyone who looks or books. The message follows when the app next runs
  `deliverEvents()`, such as within a minute, or sooner when someone takes the time. Only `listEvents` with
  `status: "cancelled"` waits for that too: until then the call is in neither of its lists, and `listBookings` has it as
  `declined`.
- **When a call loses its only booking, the call is cancelled too**, with the same `endedBy` and no message of its own.
  A group event stays on the calendar.

**Some things end because of what someone did to something else.** They have that person's `endedBy`:

| Someone                                                             | Also ends                                            | Everyone hears it from        |
| ------------------------------------------------------------------- | ---------------------------------------------------- | ----------------------------- |
| Cancels an event or a series                                        | The places, requests, invitations and waitlist in it | That one message              |
| Gives a series [an earlier end](#changing-a-series)                 | The dates past it                                    | `series.cancelled`            |
| Cancels the only booking of a call                                  | The call                                             | `booking.cancelled`           |
| Moves the only booking of a call to one with seats                  | The old call, once everyone in it has moved          | `booking.rescheduled`         |
| Says no with [`requestReschedule`](#when-a-host-needs-another-time) | That date, until it's moved                          | `booking.rescheduleRequested` |

**Nothing else cancels what's booked.** It stays when a schedule changes or is deleted, an event type is paused or
archived, a resource gets other hours, a capacity drops below who's coming, a host leaves the organization or is
removed, or a setting, a default or a limit changes.

## Attendance

- **`listAttendees({ eventId })`** has the people in one event, a page at a time: their name, whether they booked or
  were invited, what they answered in `additionalFields`, such as their level, their answer with its `comment` and
  proposed time, and whether they came. It can find only those with one `status`, one `answer`, one `attended`, or a
  name or address with some text in it. `status: "invited"` with `answer: "none"` finds whoever was invited and hasn't
  said anything, so a host can remind only them.
- **Its first page has `counts`**, for hosts and managers: how many people have each `status`, gave each `answer`, and
  came or didn't. They're for everyone in the event, whatever was asked for, so a page with tabs such as "Requests 3"
  and "Maybe 5" needs one call. `listSeriesAttendees` has the first two.
- **`markAttendance({ eventId, attendees: [{ bookingId, attended }] })`** says who came and who didn't. Someone can be
  marked as there before the start, such as at the door, and as missed once it has started. Moving the event takes its
  marks off. It changes only the people it names, so two hosts can mark at once. `attended: null` takes a mark back.
- **`listSeriesAttendees({ seriesId })`** has each person in a [series booked as a whole](#a-series-booked-as-a-whole)
  once, for its hosts and managers. Whether they came is about one date, so `attended` is `null` there. In a series
  booked by the date, everyone can be in other dates, so it's a `CONFLICT`: `listAttendees` has who's in one date, and
  `listBookings({ seriesId })` everyone's bookings with their dates.
- `listAttendees` and `listSeriesAttendees` leave out people who are waitlisted, declined or cancelled, unless `status`
  asks for them. For a series booked as a whole, the waitlist is in `listSeriesAttendees`, and so is whoever left.

Marking sends `attendance.marked`, with who did it, so the app can charge for a missed appointment or give a
certificate. Someone sees their own mark in their booking. **Reports are the app's**, such as 11 classes out of 12 or
what someone missed this year. It adds those up from the messages.

### At the front desk

Some events are for whoever turns up, such as open fencing on Thursdays. A few people book ahead. A host or manager at
the desk adds the others, while it's on or after it's over:

```ts
const { booking } = await client.scheduling.book({ eventId, person: { userId: "sam" } })
await client.scheduling.markAttendance({ eventId, attendees: [{ bookingId: booking.id, attended: true }] })
```

- **A member who booked ahead keeps their booking**, so the desk does the same for every member.
- **Someone without an account is looked for first**, by name or address, with `listAttendees({ eventId, search })`. An
  address that nobody checked [never finds a booking on its own](#people-without-an-account), so `book` would give them
  a second place.
- **`allowConflicts: true` adds someone when it's full.**
- **Adding someone sends `booking.confirmed`, as always.** Whether to email someone who's at the desk is up to the app.
  The `startTime` of each of its `events` says whether it had started.
- In a series booked as a whole, `listAttendees` has everyone's `bookingId`, and nobody can be added to a single date.

## Finding events

`listEvents` has every event on its own, so a series of 16 dates is 16 events. `listSeries` has each series once, with
its rule, its first and last date, and its seats when it's booked as a whole. Both take these, together or alone:

| Filter                                            | Finds                                                                                                                                    |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `from`, `to`                                      | What's on in that time. `from` is now unless it's given                                                                                  |
| `search`                                          | Text anywhere in the title or description, in capitals or not                                                                            |
| `metadata`                                        | The app's own data, such as `{ level: "beginner" }`                                                                                      |
| `hostId`, `eventTypeId`, `seriesId`, `resourceId` | One host's, one event type's, the dates of one series, or what's on in one [resource](#resources)                                        |
| `hasEventType`                                    | With `true` only what's booked from an event type, and with `false` only what hosts made                                                 |
| `status`                                          | `scheduled`, which is what it finds unless it's given, `cancelled`, or both as a list                                                    |
| `mine`                                            | What the caller hosts or attends                                                                                                         |
| `updatedAfter`                                    | What changed since that moment                                                                                                           |
| `orgId`                                           | Which organization's. It's the caller's own, or that of what's named, such as a `seriesId`. A signed-out visitor has to name one of them |

- **A series is in `listSeries` until its last date starts.** Since `from` is now unless it's given, one that's over
  needs an earlier `from`. `hostId` and `mine` find it for whoever hosts one of its dates, so a stand-in sees it too.
  They don't become a host of the series, and their `role` in it is `null`.
- **They come soonest first**, a page at a time, and only what the caller can see is found. A page has 50, or as many as
  `limit` says, up to 100. It's only shorter, and only has no `cursor`, when there's nothing more to find. Both go by
  what the caller gets, so neither gives away that there's something they [can't see](#what-someone-can-see), or that's
  [in a room they aren't told about](#the-apps-rules).
- **`sort: "startTime"` with `direction: "desc"` has the latest first**, such as for a "Past" tab with a `to` of now.
  `from` is then as far back as there is, unless it's given. The pair works as in GitHub's API. The start is all they
  sort by for now, so `sort` can be left out.
- **What's cancelled is left out unless `status` asks for it**, as in Nylas, so a timetable shows what's on.
- **`updatedAfter` finds what changed since a moment**, as `updated_after` does in Nylas, such as for an app that copies
  bookings to another system every night. It asks for both statuses, to hear of what was cancelled, and for a `from` as
  far back as changes still matter. Everything in that time is compared, as with `metadata`.
- **An event that a booking made has that `booking` in it**: who booked, with their account or their address, and what
  they answered in `additionalFields`. So a host's week says who each call is with, and what it's about. It's only there
  for someone who can see the booking: whoever booked, the hosts, and whom `canViewBooking` allows. When the event has a
  [`capacity`](#seats), such as office hours for 5, others can book the same time. `booking` is then `null`, and
  `listBookings({ eventId })` has them all.
- **`metadata` matches whole values** at the top of what the app keeps: text, numbers, and yes or no. The app's schema
  types it, so a filter on something that isn't there doesn't compile.
- **`hostId`, `eventTypeId`, `seriesId`, `resourceId` and each value in `metadata` can be a list**, such as
  `{ metadata: { studio: ["downtown", "harbour"] } }`, and finds what has any of them.
- **`listBookings` takes the same, an `eventId`, and `additionalFields`**, which are compared as `metadata` is. Its
  `metadata` is that of the booking's events. A booking with several dates is in the list once, at the first one that's
  found. It also takes an `answer`. Its `status` is one of [a booking's statuses](api.md#what-comes-back), and finds a
  booking when any of its dates has it, such as `pending` for everything a host still has to answer. Without one, it
  finds every booking, so people still see what was cancelled. For a series booked as a whole, it's the booking's own
  status. Its `search` looks in names and addresses, such as for a front desk. It finds the caller's own bookings, those
  they host, and those `canViewBooking` allows. `mine` keeps it to their own.

## Settings

Lengths are in minutes, except `availableDaysInFuture`. `createEvent` takes the ones marked "Both" or "Events".

| Setting                                                | What it sets                                                                                                                        | By default            | For         |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- | --------------------- | ----------- |
| `title`, `description`, `location`                     | What it's called and where it is, as text                                                                                           | Only `title` needed   | Both        |
| `hosts`                                                | [Who hosts](#who-hosts), and which of their schedules to use                                                                        | Whoever makes it      | Both        |
| `availabilityMethod`                                   | [How its hosts share the bookings](#who-hosts): `"collective"`, `"maxAvailability"` or `"maxFairness"`                              | `"maxAvailability"`   | Event types |
| `hideHostEmail`                                        | Keeps [hosts' email addresses](#who-hosts) from the people in it                                                                    | `false`               | Both        |
| `showAttendees`                                        | Lets the people in it see [each other's names](#the-apps-rules)                                                                     | `false`               | Both        |
| `resourceIds`                                          | [The rooms or other resources](#resources) it uses                                                                                  | None                  | Both        |
| `resourcesByDate`                                      | [Others on some of its dates](#resources), when it repeats                                                                          | None                  | Events      |
| `durationMinutes`                                      | How long it is                                                                                                                      | `30`                  | Both        |
| `capacity`                                             | The most people it takes, or [seats](#seats)                                                                                        | See above             | Both        |
| `requiresConfirmation`, `confirmWithin`                | [Whether a host has to confirm](#when-a-host-has-to-confirm), and how long they have                                                | `false`, and no limit | Both        |
| `minimumRescheduleNotice`, `minimumCancellationNotice` | How long before the start whoever booked can still change it                                                                        | `0`                   | Both        |
| `disableRescheduling`, `disableCancelling`             | Whoever booked can't move it, or can't cancel it                                                                                    | `false`               | Both        |
| `minimumBookingNotice`                                 | How long before each start someone can still book                                                                                   | See below             | Both        |
| `opensAt`, `closesAt`                                  | The moments booking starts and stops, such as a sign-up week                                                                        | Always open           | Both        |
| `reminders`                                            | `{ minutesBeforeEvent, recipient }` or `{ minutesAfterEvent, recipient }`, where `recipient` is `"hosts"` or `"attendees"`, up to 5 | None                  | Both        |
| `isLocationPublic`                                     | Whether [everyone who can see it](#the-apps-rules) gets the `location` before they book                                             | `false`               | Both        |
| `isPublic`                                             | Whether anyone can see and book it                                                                                                  | `false`               | Both        |
| `metadata`                                             | The app's own, checked by its schema                                                                                                | None                  | Both        |
| `recurrence`                                           | [When it repeats](#repeating). On an event type, how someone's own appointments do                                                  | Once                  | Both        |
| `excludedDates`                                        | [The days it leaves out](#days-to-leave-out)                                                                                        | None                  | Events      |
| `bookedAsWhole`                                        | [Whether people sign up for the series](#a-series-booked-as-a-whole), not its dates                                                 | `false`               | Events      |
| `waitlist`                                             | [Whether people can wait for a place](#waitlist)                                                                                    | None                  | Events      |
| `hours`                                                | [The hours it can be booked](#hours-for-one-event-type), inside each host's own                                                     | All of the host's     | Event types |
| `intervalMinutes`                                      | The gap between start times                                                                                                         | The `durationMinutes` | Event types |
| `bufferBefore`, `bufferAfter`                          | Time kept free around it                                                                                                            | `0`                   | Event types |
| `availableDaysInFuture`                                | How many days ahead can be booked                                                                                                   | `60`                  | Event types |
| `maxPerDay`                                            | How many of these a host takes in a day. [Their schedule](#how-many-a-day) can have one for everything                              | No limit              | Event types |
| `maxOccurrences`                                       | How many dates someone can book at once, when it has a `recurrence`                                                                 | `1`                   | Event types |
| `scheduleId`                                           | [The hours of the location](#hours-of-a-location) it's at, for an app that doesn't keep rooms                                       | None                  | Event types |
| `isPaused`, `isArchived`                               | No new bookings, and for archived, not listed either                                                                                | `false`               | Event types |

- `minimumBookingNotice` is `60` for an event type and `0` for an event a host makes. `closesAt` is one moment for a
  whole series, so a series that stops taking people 2 hours before each date uses `minimumBookingNotice: 120`.
- **A reminder with `minutesAfterEvent` counts from the end**, such as
  `{ minutesAfterEvent: 60, recipient: "attendees" }` to ask how it went. It follows the event when it moves, and isn't
  sent when it's cancelled.
- **An event keeps its own copy.** Changing, pausing or archiving an event type never touches what's already on the
  calendar, which people can still move and cancel.
- **The app sets its own defaults once**, apart for event types and for the events hosts make. What someone sets still
  wins. A default is filled in when something is made, so changing one leaves what's there as it was.
- To stop people setting something, refuse it in `hooks.before`, such as in `createEventType`.

```ts
scheduling({
  defaults: {
    eventType: { availableDaysInFuture: 90, bufferAfter: 10 },
    event: { capacity: 20 }
  },
  limits: { peoplePerEvent: 5000, hostsPerEventType: 20 }
})
```

[The options page](options.md) has the TypeScript type of everything `scheduling()` takes, with every default and limit.

## The app's rules

| Rule                  | Decides                                                                                             | Receives                                                                 | By default                                                         |
| --------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------ |
| `canManage`           | Who makes event types, series and events, and who manages one they can see, besides its hosts       | `actor`, `orgId`, `hosts`, and the `eventType`, `event` or `series`      | A signed-in person who isn't anonymous, when they're the only host |
| `canView`             | [What someone sees](#what-someone-can-see) of the private event types, and of the events hosts make | `actor`, `orgId`, and the `type`: `"eventType"`, `"event"` or `"series"` | Its organization's members                                         |
| `canViewBooking`      | [Which bookings someone sees](#what-someone-can-see), besides their own and those they host         | `actor`, `orgId`                                                         | No others                                                          |
| `canBook`             | Who can book it                                                                                     | `actor`, and the `eventType`, `event` or `series`                        | Anyone who sees it by the app's rules                              |
| `canBookWhenShared`   | Whether a shared link lets someone book                                                             | `share`, and the same                                                    | Nobody                                                             |
| `canViewSchedules`    | Who sees someone's hours, or a location's                                                           | `actor`, `userId`, `scheduleId`                                          | That person, and whoever can change them. For a location's, nobody |
| `canManageSchedules`  | Who sets someone's hours, or a location's                                                           | `actor`, `userId`, `scheduleId`                                          | That person. For a location's, nobody                              |
| `getBusyTimes`        | When people are busy outside the app, as a [list of times](#busy-times)                             | `userIds`, `from`, `to`                                                  | Never                                                              |
| `hooks.before.{call}` | Anything else, by changing the input or refusing it                                                 | `input`, `actor`, `request`, and what it's about                         | Nothing                                                            |

`canManage`, `canViewBooking`, `canViewSchedules` and `canManageSchedules` are only asked about someone signed in. In
the others, `actor` is `null` for a visitor.

**`canManage` and `canViewBooking` are only asked about someone acting in the organization it belongs to**, or in none
when it has none, so an admin of one organization never sees or manages another's bookings. `canView` and `canBook` are
asked about people from anywhere, so one that goes by role also checks `actor.orgId`.

**26 calls have a `hooks.before`**: every call that changes something, and `getAvailability`. Besides the `input`,
`actor` and `request`, each gets what it's about:

| Gets                                 | In                                                                                                                                                                                                   |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Nothing else, since it's new         | `createEventType`, `createEvent`, `createSchedule`                                                                                                                                                   |
| The `eventType`                      | `updateEventType`                                                                                                                                                                                    |
| The `eventTypes`                     | `getAvailability`, and none when it's about people or resources                                                                                                                                      |
| The `event`                          | `updateEvent`, `cancelEvent`, `invite`, `markAttendance`                                                                                                                                             |
| The `series`                         | `updateSeries`, `cancelSeries`, `inviteToSeries`, `addSeriesAttendees`                                                                                                                               |
| The `eventType`, `event` or `series` | `book`                                                                                                                                                                                               |
| The `booking` and its `events`       | `updateBooking`, `cancelBooking`, `cancelBookingEvent`, `rescheduleBooking`, `requestReschedule`, `answerRequest`, `answerInvitation`, `answerBookingEvent`, `promoteBooking`, `promoteBookingEvent` |
| The `schedule`                       | `updateSchedule`, `deleteSchedule`                                                                                                                                                                   |

A hook gets `metadata` and `additionalFields` as the app's schemas returned them, so a default is filled in and a number
that was sent as text is a number. What it returns is saved as it is, without going through the schema a second time.

For a studio where teachers add their own classes, and some meetings are only for the people invited:

```ts
canManage: ({ actor, hosts }) =>
  actor.roles.includes("admin") || (actor.roles.includes("teacher") && hosts.length === 1 && hosts[0] === actor.userId),
canView: ({ actor, orgId, type }) =>
  orgId !== null && actor?.orgId === orgId && (type === "eventType" || { metadata: { inviteOnly: false } })
```

- **A manager is whoever `canManage` allows.** An event's hosts can always do what's marked "hosts and managers" for it.
  Anyone else has to [see it](#what-someone-can-see) first, and then `canManage` says whether they can.
- **`canManage` gets the thing it's about**, which has no `id` yet when it's being made. So an app can let a front desk
  manage events without making them. For `getAvailability` and booking an open slot, hosts and managers are the event
  type's, so the rule gets the `eventType`. A desk that books for others is let through for one with an `id` too, and
  `hooks.before.updateEventType` keeps it from changing it. An app that doesn't want hosts to cancel refuses it in
  `hooks.before.cancelEvent` and `hooks.before.cancelSeries`.
- **`canManage` and `canBook` get exactly one of `eventType`, `event` and `series`.** It's the `series` for `getSeries`,
  `listSeries` and a series booked as a whole. Booking all the dates that are left asks about the `series` and then
  about each `event`, so a date with its own rules keeps them.
- **`showAttendees` shows names and nothing else.** Anyone with a place or an invitation then gets the `id` and `name`
  of those who said yes, and `search` looks only in names. Addresses, user ids, bookings, other answers, who's waiting
  and attendance are for hosts and managers. Someone who's only looking at an event sees no names, also when it's
  public.
- **An event that a booking made is only for the people in it, its hosts, and whoever `canViewBooking` allows.**
  `isPublic` and `canView` are for event types and the events hosts make, so nobody can read a host's calendar from the
  calls people booked.
- **`location` is for people with a place, people who were invited, hosts and managers.** Someone who's still waiting
  for a yes doesn't get it, and neither does someone who cancelled. With `isLocationPublic: true`, everyone who can see
  it gets it before they book, such as for a club at one address.
- **Someone whose place in a private event was cancelled or declined sees only its title and time in their booking**,
  without its `description` or `metadata`. When the whole event is cancelled, the people in it still see all of it.
- **`metadata` on an event type or event is for whoever can see it.** Notes for hosts go in
  [comments](#with-the-other-features).
- **User ids in `hosts`, `attendeeIds`, `userIds`, `person` and `people` have to be members** of the event's
  organization, so nobody can learn when a stranger is busy. Anyone else is invited by address. Outside an organization,
  there are no members to check, so only server code can use `attendeeIds`, `person` or a user id in `people`, or ask
  when someone else is free, and `canManage` says who can name other hosts.
- **In an organization, what someone gets by their user id lasts while they're a member**: hosting, and seeing a private
  event a host added them to. The `key` and the address of a booking a host made for their user id stop opening it then
  too. Dates added later leave them out. When a host has left, managers see their events and swap the host or cancel.
- Without an organization, something private is only for its hosts and whoever made it.
- **`resourceIds` are for whoever gets the `location`**, since a room says where it is. For anyone else they're empty,
  and an event isn't in `listEvents({ resourceId })`. Members of the organization can still see that the room is taken
  then, but not by what, with [`listBusyTimes`](#resources), and a host who [takes it anyway](#booking-over-a-conflict)
  gets the same in `overlaps`.

### What someone can see

**`canView` and `canViewBooking` answer yes, no, or with a filter that the database applies.** The app is asked once for
a whole list, "Which bookings can Priya see?", and not about one booking after another. For a front desk that sees the
bookings of its own studios:

```ts
canViewBooking: async ({ actor }) => {
  if (actor.roles.includes("admin")) return true
  const studios = await studiosOf(actor.userId) // the app's own table
  return { metadata: { studio: studios } }
}
```

- **`true` is everything in that organization, and `false` nothing more than what's theirs anyway**: what they booked,
  host or are in, and for `canView` what's public.
- **A filter has what [lists](#finding-events) filter by**: `hostId`, `eventTypeId`, `hasEventType`, `seriesId`,
  `resourceId` and `metadata`, and for bookings `additionalFields`. All of it has to match. In a list of filters, one of
  them does, such as `[{ hostId: team }, { metadata: { studio: "downtown" } }]`.
- **It goes by what scheduling has.** Which studios Priya works at is in the app's own table, so the app looks that up
  first, once.
- **The same answer counts when someone opens one**, so a list and a page never disagree. What someone can't see is a
  `NOT_FOUND`, or an `UNAUTHENTICATED` when they aren't signed in, and so is what isn't there.
- **An empty list finds nothing, and an `undefined` in a filter is an error.** So someone who has no studio yet sees no
  bookings, and never all of them.
- **What was saved before the app added a field doesn't have it**, so `{ inviteOnly: false }` leaves it out until the
  app saves it again.
- **Seeing comes before changing.** `canManage` is a yes or a no about one thing that someone can already see, or that's
  being made. An app whose admins manage every booking also lets them see them, in `canViewBooking`.
- **A list is one query**, for everything someone can see: their own, what they host, what's public, and what the rule
  lets through. The database puts those together, the soonest first, so the server never gets a row that it has to leave
  out.

**None of this is saved.** A rule is a function in the app's code. `canBook`, `canManage` and the others in an answer's
`viewer` are worked out for whoever asks, each time, so changing a rule or someone's role counts at once.

## Messages

| Message                                                                   | Carries                                                                                                                                                                                                                                                                                 |
| ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `booking.requested`                                                       | The `booking`, its `events` that are waiting for an answer, and `people`                                                                                                                                                                                                                |
| `booking.confirmed`                                                       | The `booking`, the `events` it's about, each with its `previousStatus`, `people`, and `fromWaitlist`                                                                                                                                                                                    |
| `booking.declined`, `booking.cancelled`                                   | The `booking`, the `events` it's about, each with its `previousStatus`, `people`, and the `reason` and `endedBy`                                                                                                                                                                        |
| `booking.updated`                                                         | The `booking`, the `events` it's about, `people`, what `changed`, and the `reason`                                                                                                                                                                                                      |
| `booking.rescheduled`                                                     | The `booking`, the `events` that moved, each with its `previousEventId`, `previousStartTime` and `previousEndTime`, `people`, and the `reason` and `rescheduledBy`                                                                                                                      |
| `booking.rescheduleRequested`                                             | The `booking`, the `events` it's about, `people`, and the host's `answer`, `comment` and `proposedTime`                                                                                                                                                                                 |
| `waitlist.joined`, `waitlist.offered`, `waitlist.expired`                 | The `booking`, the `events` it's about, and `answerBy` or `endedBy`                                                                                                                                                                                                                     |
| `event.created`                                                           | The `event`, and `people`                                                                                                                                                                                                                                                               |
| `event.updated`                                                           | The `event`, `people`, what `changed`, the `reason`, the `previousLocation` and `previousResourceIds`, and the `addedHosts` and `removedHosts`                                                                                                                                          |
| `event.rescheduled`                                                       | The `event`, with its `previousStartTime` and `previousEndTime`, `people`, and the `reason` and `rescheduledBy`                                                                                                                                                                         |
| `event.cancelled`                                                         | The `event`, `people`, each with their `previousStatus`, and the `reason` and `endedBy`                                                                                                                                                                                                 |
| `event.reminder`                                                          | The `event`, `people`, and the `reminder` as it was set                                                                                                                                                                                                                                 |
| `series.created`, `series.extended`                                       | The `series`, the `eventIds` it added, and `people`. `series.extended` also has the [`missingResources`](#resources), each with its `eventId` and `resourceId`                                                                                                                          |
| `series.updated`                                                          | The `series`, the `events` it reached, each with its `id`, `startTime`, `endTime`, `resourceIds`, what `changed` on it and its `previousResourceIds`, `people`, what `changed`, the `reason`, the `previousLocation` and `previousResourceIds`, and the `addedHosts` and `removedHosts` |
| `series.rescheduled`                                                      | The `series`, the `events` that moved, each with its `id`, `startTime`, `endTime`, `previousStartTime` and `previousEndTime`, `people`, and the `reason` and `rescheduledBy`                                                                                                            |
| `series.cancelled`                                                        | The `series`, the `eventIds` it reached, `people`, each with their `previousStatus`, and the `reason` and `endedBy`                                                                                                                                                                     |
| `attendee.invited`                                                        | The `booking`, the `events` it's about, and the host's `comment`                                                                                                                                                                                                                        |
| `attendee.answered`                                                       | The `booking`, the `events` it's about, the `answer`, its `comment` and `proposedTime`                                                                                                                                                                                                  |
| `attendance.marked`                                                       | The `event`, and the `attendees` who were marked, each with `attended`                                                                                                                                                                                                                  |
| `eventType.created`, `eventType.updated`                                  | The `eventType`, and what `changed`                                                                                                                                                                                                                                                     |
| `schedule.created`, `schedule.updated`                                    | The `schedule`, and what `changed`                                                                                                                                                                                                                                                      |
| `schedule.removed`                                                        | The `scheduleId`, the `userId` of whose hours they were, or `null` for a location's, and the `orgId` of a location's                                                                                                                                                                    |
| `eventType.removed`, `event.removed`, `series.removed`, `booking.removed` | The `eventTypeId`, `eventId`, `seriesId` or `bookingId`, and the `orgId`                                                                                                                                                                                                                |
| `user.removed`, `person.removed`, `organization.removed`                  | The `userId`, the `id` or the `orgId`, and the `orgId` too when someone was removed from only one organization                                                                                                                                                                          |

- **Scheduling sends no emails.** The app does, from these, the way it sends any other.
- **Each call sends one message, named after what it was called on**, and a move sends two. `book` sends
  `booking.confirmed` and no `event.created`. `cancelBooking` sends `booking.cancelled`, also when the event goes with
  it. `cancelEvent` sends `event.cancelled` and `cancelSeries` sends `series.cancelled`, with everyone who had a place,
  an invitation or a spot on the waitlist. When a place goes to someone who was waiting, that's a message of its own.
- **Every change sends `updated`, and a move sends `rescheduled` as well**, so the app can send a different email for a
  new time. One booking that moves sends `booking.updated` and `booking.rescheduled`. A host who moves an event for
  everyone sends `event.updated` and `event.rescheduled`, and one who moves a series sends `series.updated` and
  `series.rescheduled`.
- **A new end for a series sends `series.updated`**, and `series.extended` as well with the dates it added, or
  `series.cancelled` with the ones that are gone.
- **`changed` lists the fields that changed**, such as `["startTime", "endTime"]` for a move or `["location"]` for a new
  address. A new place has the `previousLocation` with it, and another resource the `previousResourceIds`. That's `null`
  for the first one, such as a video link the app made and saved, so nobody gets an email that the place changed. A new
  host has the `addedHosts` and `removedHosts`, with the same fields as `hosts`, so the app can write to the one who was
  taken off.
- **In `series.updated`, each of the `events` has a `changed` of its own**, since a change to a series can differ by
  date: a new room on two of them, or a new title that one already had. An email about someone's dates lists the ones
  where something changed. It's empty for all of them when only the series' end did. The `changed` and
  `previousResourceIds` beside them are about the series as a whole.
- **A move that needs a host's yes is `pending`** in its `booking.rescheduled`. The app waits for `booking.confirmed`
  before it writes that someone's new time is set.
- **Each event has a `sequence`, a number that goes up with every change.** It's for the calendar file an app can attach
  to its emails, which puts the event in Google Calendar, Outlook or Apple Calendar. When the event moves, those only
  trust a file with a higher number than the last one. The event's `id` is the file's own id. Both services have this
  number too.
- **An event has its `previousStartTime` in the message about a move**, the time just before it. That differs from its
  `originalStartTime`, the one that a series' rule gave it.
- **What was there before starts with `previous`**, as in Cal.com.
  - `previousEventId` is the event a booking left. When it moves to another date of a series, or away from a time that
    others booked too, it's in another event from then on, and the app needs the old one's id to take it off someone's
    calendar. When the event itself moved, it's the same as its `id`.
  - `previousStatus` is [what they had](api.md#what-comes-back), or `null` for something new. So the app can write
    "you've given up your place" to one person and "you're off the waitlist" to another, and knows who may get money
    back.
- **A reminder has everything its email needs.** The `reminder` is the one that's due, such as
  `{ minutesBeforeEvent: 60, recipient: "hosts" }`, so the app can send one text a day before and another an hour
  before. `recipient` says who it's for, and the `event` and `people` are always there, so a host's reminder can say who
  the call is with.
- **Changed hours send a message too**, so the app can tell Grace that her manager changed hers. The `actor` says who
  did it. When a schedule becomes the default, its own message says so, and the one it replaced sends none.
- **An app that emails about changes and about moves** leaves out an `updated` whose `changed` has `startTime` or
  `endTime`, so nobody gets two emails about one move.
- **A proposed time sends neither**, since nothing has moved. An attendee's comes with `attendee.answered`, and a host's
  with `booking.rescheduleRequested`. When it's taken, the move sends its two.
- **A `removed` message has nobody to tell.** It's for the app's server and the other features, once the thing it names
  is gone.
- **A message about a booking, an event, a series or an event type says which organization it's in**, with core's
  [`getOrgId`](../../../core/better-apps/README.md#which-organization-an-event-is-about), so a feature that hears every
  event gets it whole. It also names the records it's about: a booking and its event, or its series when it has many
  dates. None is restricted, since an organization's bookings are for everyone who works there. Hours aren't in it, as a
  person's count in every organization they're in, and neither is anything `removed`.
- A change to many dates is about the `series`, not each date, so nobody gets 16 emails about one new room.
- **The app can write an email from the message alone.** [The API page](api.md#in-a-message) has every field. `people`
  is everyone to tell besides the hosts. Each has what they answered in `additionalFields`, such as a number to text,
  and `canReschedule` and `canCancel`, so the app knows which links to show. A message never carries a `key`. The app's
  server gets those with `getBookingKeys` when it writes the links, for a whole series at once.
- **An event in a message has all of its `hosts`**, such as one from each group, with their name, address and time zone.
  The app writes to hosts as well, so their addresses are there with `hideHostEmail` too. The app then leaves them out
  of what it sends to everyone else.
- **`requestReschedule` sends `booking.rescheduleRequested`**, also when a `no` cancels the event, so the app's email
  can ask for a new time. Whoever booked then sends `booking.updated` and `booking.rescheduled` by moving it, or
  `attendee.answered` by keeping the time.
- `booking.requested` carries every date of the booking that's waiting for an answer.
- **A place from the waitlist is a `booking.confirmed`**, with the dates it's for and `fromWaitlist: true`. So what the
  app already does for a new booking works for these too.

### Keeping a history

There are no calls for what changed before, and Nylas has none either. Every message says who did it and what was there
before, so an app that wants a history page saves the ones it shows:

```ts
export const bookingHistory = defineFeature({
  id: "bookingHistory",
  on: {
    scheduling: {
      "booking.rescheduled": (message) => saveToHistory(message),
      "event.cancelled": (message) => saveToHistory(message)
    }
  }
})
```

The app then decides who can read it and how long it's kept. On `user.removed` and `person.removed`, it clears its own
copy too.

### Its own timers

Scheduling sends itself seven more messages, each due at its own time. An app doesn't listen for them. They need
`app.deliverEvents()` [on a schedule](../../../core/better-apps/README.md#events), such as every minute.

| Timer               | Due                               | Does                                                                                                      |
| ------------------- | --------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `event.due`         | Whatever comes first for an event | Sends the reminders that are due, or closes its waitlist. Then it sets the next one                       |
| `series.due`        | Whatever comes first for a series | Closes the waitlist of a series booked as a whole, and adds the next dates to one with no end             |
| `request.expire`    | A request's `answerBy`            | Declines what nobody has answered                                                                         |
| `offer.expire`      | An offered place's `answerBy`     | Gives the place to whoever is next                                                                        |
| `waitlist.continue` | The next run                      | Gives away the rest when more places open, or more people are told that it closed, than fit in one change |
| `change.continue`   | The next run                      | Goes on with a [big change](#big-changes) to a series, a part at a time                                   |
| `removal.continue`  | The next run                      | Goes on removing a person or an organization, a part at a time                                            |

**An event has one timer, for whatever comes first.** An event with a reminder a day before and another an hour before
has one that's due a day before. When that one runs, it sends the reminder and sets the next, for an hour before. So a
year of daily classes with five reminders and a waitlist sets 365 timers when it's made, not 2,190. An event with
nothing due has none. [Tables](tables.md) says how each reminder goes out once.

## With the other features

Event types, events, series and bookings are subject types, such as `scheduling.event` and `scheduling.booking`. So
other features attach to them:

| Feature     | Such as                                                                                                          |
| ----------- | ---------------------------------------------------------------------------------------------------------------- |
| Short links | A link to a booking page, one that opens a private event type, or one that says who sent them                    |
| Attachments | A class's handouts, or documents someone who's signed in adds to their booking                                   |
| Comments    | Notes between hosts about a booking, in a `visibility` only hosts pass, since whoever booked sees it too         |
| Presence    | Who else is looking at the class list                                                                            |
| Approvals   | [Who has to agree](#when-a-host-has-to-confirm) to an appointment. Someone who's signed in can see the responses |

A booking's `key` works only here. For someone without an account to see a booking's documents, the app makes them a
short link to it.

## Removing someone

Server code can remove a person's data, as in the other features: `removeUser` for an account, `removePerson` for an
address, and `removeOrganization`. The first two take an `orgId` to cover only one organization.

```ts
while (!(await app.api.scheduling.removeUser({ userId })).done);
```

- **Each call does a part and returns `{ done }`.** Call it until that's `true`. A part is small enough for one request
  on Cloudflare D1's free plan, so there each call needs a request of its own, such as from a queue.
- **The last call leaves the rest to `app.deliverEvents()`**, such as giving their places to whoever is next and
  clearing its own log. `user.removed`, `person.removed` or `organization.removed` says when that's done.
- **`removePerson` takes the address as `id`**, as in the other features: `removePerson({ id: "sam@client.example" })`.

- Places they still have ahead are cancelled, by the rule [`removed`](#who-or-what-ended-it), and go to whoever is next.
  Hosts hear about it, without a name.
- They also give up their place in what a host had cancelled, so they aren't in it when the host brings it back. Nobody
  hears about that again.
- Their name, address, `additionalFields`, reasons, comments and what [scheduling's own log](tables.md) says about them
  are cleared. Reminders leave them out.
- The log knows what someone made, so [nothing has to be read from end to end](tables.md#indexes).
- The emptied rows stay, so counts and other people's bookings are right. Their `key` doesn't open them any more, so a
  link that someone kept is a dead end.
- `removeUser` also takes them off event types and series, so new dates don't get them, and deletes their schedules.
  With an `orgId`, it's only that organization's, and their schedules stay. Events they host stay, so swap the host or
  cancel those first.
- `removeOrganization` deletes everything it has, its resources and its locations' schedules included. Each event type,
  event, series and booking sends its own `removed`, so the comments and documents on it can go too.

## Getting it right

- **Booking an open slot never books a host or a resource twice, and an event never goes over its capacity unless a host
  lets someone in**, even when people pick the same thing at the same moment. A host is only in two places, and a
  resource only in use twice, when a host or manager [asked for it](#booking-over-a-conflict).
  [Tables](tables.md#never-booked-twice) says how. Signing up for an event or saying yes doesn't check what else that
  person has on.
- **Times are stored in UTC, with the time zone they were set in.** Repeating and daily limits are worked out in that
  zone. It uses `date-fns` and `@date-fns/tz`, as short links do, and
  [`rrule-temporal`](https://github.com/ggaabe/rrule-temporal) for the rules.

## Limits

**Everything has a limit, and an app can change each one**, such as 50 hosts for an event type or 1,000 people in an
event. [The options page](options.md#limits) lists all 17, with what each is by default.

### Big changes

A change writes a row for each person on each date, so 100 people in a series of 52 dates are 5,200 rows.

- **Inviting or adding more people than fits in one change is `INVALID_INPUT`**, and the message says how many fit. The
  hooks send a long list in groups, so a host can add everyone at once. If a group fails, those before it are in.
  Sending the whole list again only adds the rest.
- **Moving or cancelling an event takes everyone in it along at once.** It's a few statements for 1,000 people as for
  one, so it's never refused for its size.
- **Moving, cancelling or making room in a series isn't either.** The series, its hosts and its resources change at
  once, so nobody can book what's gone and none of them is booked twice. The people in it follow, a part at a time.
- **A message with very many people goes out in parts.** Each has the same `event` or `series` and some of the `people`,
  so an email still reaches everyone once. That's how it goes for each part of a change to a series, and for a message
  that would be over 1 MB, such as when 1,000 people each filled in a long form.
- **On D1's free plan, the people in a big series take a while.** A run of `app.deliverEvents()` gets to about two parts
  there, before the 50 queries of a request are used. The paid plan allows 1,000.
- **Booking is never split.** One person takes every date of a series, or none.

## Compared with Nylas and Cal.com

[Nylas Scheduler](https://developer.nylas.com/docs/v3/scheduler/) is the level to aim for. Names are theirs where they
have one, in the style of TypeScript: availability, slots, `startTime`, `endTime`, `durationMinutes`, events, series,
`recurrence`, bookings, event types, schedules, hosts, attendees, `status` and `pending`.

| They have                                                                                                                                                                                                                                                                       | Here                                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| [One-on-one, collective and round robin](https://developer.nylas.com/docs/v3/scheduler/meeting-types/) meetings, with max-availability and max-fairness                                                                                                                         | [The same](#who-hosts)                                                                                                       |
| [Fixed hosts and round-robin groups](https://cal.com/help/event-types/round-robin), from Cal.com                                                                                                                                                                                | [The same](#who-hosts)                                                                                                       |
| [Repeating by `RRULE`](https://developer.nylas.com/docs/v3/calendar/recurring-events/), from Nylas                                                                                                                                                                              | [The same](#repeating). One call moves every later date, and another pattern is a new series                                 |
| [Rooms and equipment](https://developer.nylas.com/docs/cookbook/calendar/book-room-resources/), in an event's `resources`, from Nylas                                                                                                                                           | [The same](#resources), with hours of their own, and also on event types and series. The app says what each one is           |
| A Scheduler configuration for each location, from Nylas                                                                                                                                                                                                                         | An event type for each, with the location's [`scheduleId`](#hours-of-a-location)                                             |
| [Group events](https://developer.nylas.com/docs/v3/calendar/group-booking/) with seats                                                                                                                                                                                          | [Seats](#seats), with a waitlist and series booked as a whole                                                                |
| [Bookings the organizer confirms](https://developer.nylas.com/docs/v3/scheduler/customize-booking-flows/)                                                                                                                                                                       | [Confirming](#when-a-host-has-to-confirm), or approvals                                                                      |
| Hiding the organizer's email address, from Cal.com                                                                                                                                                                                                                              | `hideHostEmail`                                                                                                              |
| Proposing another time, from Cal.com, Google Calendar and Outlook                                                                                                                                                                                                               | [With an answer](#invitations-and-answers)                                                                                   |
| Request reschedule, from Cal.com                                                                                                                                                                                                                                                | [The same](#when-a-host-needs-another-time), and the host can propose a time or keep the old one booked                      |
| [A waitlist that holds a seat for 10 minutes](https://cal.com/docs/features/cal-events-waitlist), from Cal.com                                                                                                                                                                  | [`mustConfirm`](#waitlist). Without it, the next person gets the place at once                                               |
| Promoting someone from the waitlist by hand, from Cal.com                                                                                                                                                                                                                       | [The same](#promoting-someone)                                                                                               |
| Hiding attendees from each other, with `hide_participants` in Nylas and `showAttendeeInfo` in Cal.com                                                                                                                                                                           | [`showAttendees`](#the-apps-rules)                                                                                           |
| [`event.updated` and `booking.rescheduled`](https://developer.nylas.com/docs/reference/notifications/scheduler/booking-rescheduled/) for one move, from Nylas                                                                                                                   | [`updated` and `rescheduled`](#messages), with `previousStartTime` and `previousEndTime`                                     |
| Notifications an email can be written from, with [Nylas's](https://developer.nylas.com/docs/reference/notifications/scheduler/booking-created/) `old_start_time` and [Cal.com's](https://cal.com/help/webhooks) `previousLocation`, `addedHostUserIds` and `removedHostUserIds` | [The same](api.md#in-a-message), with who did it                                                                             |
| [Busy times](https://cal.com/docs/api-reference/v2/calendars/get-busy-times) in Cal.com, and [free/busy](https://developer.nylas.com/docs/v3/calendar/check-free-busy/) in Nylas                                                                                                | The app's [`getBusyTimes`](#busy-times)                                                                                      |
| Weights and priorities between hosts, from Cal.com                                                                                                                                                                                                                              | [Left out](#left-out)                                                                                                        |
| [Restriction schedules](https://cal.com/help/event-types/restriction-schedule), from Cal.com                                                                                                                                                                                    | An event type's own [`hours`](#hours-for-one-event-type)                                                                     |
| [When one person or several are free](https://developer.nylas.com/docs/v3/calendar/calendar-availability/), without an event type                                                                                                                                               | [Availability of people](#of-people)                                                                                         |
| A reason for a move, and what someone's status was before, from Cal.com                                                                                                                                                                                                         | [The same](#messages), as `reason` and `previousStatus`                                                                      |
| Lists without what's cancelled, from Nylas                                                                                                                                                                                                                                      | [The same](#finding-events)                                                                                                  |
| `cancelledBy` and `rescheduledBy`, from Cal.com                                                                                                                                                                                                                                 | [`endedBy`](#who-or-what-ended-it), which declined requests and waitlists have too, and `rescheduledBy`                      |
| Marking who didn't come, from Cal.com                                                                                                                                                                                                                                           | [Attendance](#attendance), as one mark for each person: came or didn't                                                       |
| A [History tab](https://cal.com/help/enterprise/audit-logs) on a booking, from Cal.com                                                                                                                                                                                          | [The app's own](#keeping-a-history), from the messages                                                                       |
| Notice, days ahead, buffers, cancellation notice, reminders and extra fields                                                                                                                                                                                                    | [Settings](#settings), and [`additionalFields`](#booking), which is Nylas's name                                             |
| Cancelling the rest of a booking that repeats, a note with an invitation, and a retry key that only fits one request, from Cal.com                                                                                                                                              | [`fromEventId`](#cancelling-the-rest), [`comment`](#invitations-and-answers) and [the same](#moving-changing-and-cancelling) |
| Something sent once a meeting is over, from Cal.com                                                                                                                                                                                                                             | A [reminder](#settings) with `minutesAfterEvent`                                                                             |
| The event type sets how a call repeats, and whoever books how many times, with `recurrenceCount` in Cal.com                                                                                                                                                                     | [The same](#repeating)                                                                                                       |
| The start of an event someone books, to notice that it moved, in both                                                                                                                                                                                                           | [The same](#booking), and the hooks send it                                                                                  |
| `sequence` in Nylas and `iCalSequence` in Cal.com, for calendar files                                                                                                                                                                                                           | [`sequence`](#messages)                                                                                                      |
| [`original_start_time`](https://developer.nylas.com/docs/reference/api/events/) on a date that was moved, from Nylas                                                                                                                                                            | [`originalStartTime`](#changing-a-series)                                                                                    |
| Counts for a list of attendees, and finding who hasn't answered, from Cal.com                                                                                                                                                                                                   | [`counts`, and `answer: "none"`](#attendance)                                                                                |
| Open times by the visitor's own day, in both                                                                                                                                                                                                                                    | [`days`](#time-zones)                                                                                                        |
| Saying with each new schedule whether it's the default, from Cal.com                                                                                                                                                                                                            | [The same](#schedules), and nobody has hours until they set them                                                             |
| [Time off](https://cal.com/help/availabilities/out-of-office) as one stretch that closes every schedule, from Cal.com                                                                                                                                                           | [The same](#time-off), as an override in the default schedule                                                                |
| `updated_after` on lists, from Nylas                                                                                                                                                                                                                                            | [`updatedAfter`](#finding-events)                                                                                            |
| [Booking over a conflict](https://cal.com/docs/api-reference/v2/bookings/create-a-booking), with `allowConflicts`, from Cal.com                                                                                                                                                 | [The same](#booking-over-a-conflict), for hosts and managers. It covers after hours and a full series too                    |
| [A limit over everything one person hosts](https://cal.com/docs/features/user-booking-limits), from Cal.com                                                                                                                                                                     | [`maxPerDay`](#how-many-a-day) on their default schedule, next to the one on an event type                                   |
| One place for each booking when there are seats, from Cal.com                                                                                                                                                                                                                   | [The same](#people-who-come-along), and who someone brings goes in `additionalFields`                                        |
| What someone may see as part of the query, from Cal.com                                                                                                                                                                                                                         | [The same](#what-someone-can-see), with a filter that the app's rule answers                                                 |
| Google, Microsoft and other calendars, read and written                                                                                                                                                                                                                         | The app's `getBusyTimes`, with calendar adapters [for later](#left-out)                                                      |
| Video links                                                                                                                                                                                                                                                                     | The app makes one on `booking.confirmed` and saves it as the `location`                                                      |
| Their own emails and booking page                                                                                                                                                                                                                                               | The app's, from messages and hooks                                                                                           |

## Left out

**For later**, once an app needs it: Google and Outlook calendar adapters, waiting for a call time that's taken, holding
a slot while someone fills in the form, limits for a week or a month, marking a host as absent, handing a call to the
next free host, a resource that several events share, such as 6 pottery wheels, `.ics` files, event types with a choice
of lengths, weights and priorities between hosts, and ready-made components, such as a booking page or a calendar.

**Not offered:** picking a host at random, people choosing their host, rules of the app's own for who hosts, and instant
meetings, where someone talks to whoever can join right now.

**Not scheduling:** taking payments, sending emails, making video links, tickets to scan at the door, building forms,
who someone brings along, which room to use and what's in it, how long it takes to get from one location to another, a
history to read, attendance reports, calling off an event that's too small, and someone's own settings, such as their
language. Those are the app's, or another feature's.

**When Nylas and Cal.com differ in how much they do, Nylas is the example.** Both schedule, but Cal.com is a whole app
and Nylas is an API for building one, as this is. So a call takes a `timeZone` where the time depends on it, and nothing
here remembers which one, or which language, someone likes.

## Decided

The user settled these on 2026-12-23 and 2026-12-24, and approved the spec as a whole on 2026-12-24.

- **The API is RESTful**, and core learns it first.
- **No calendar adapters in the first version.** The app passes in busy times.
- **Calling off an event that's too small is the app's**, from a reminder that says how many are coming.
- **A waitlist is in the first version**, for a date or for a series as a whole. When a place opens, the next person
  gets it at once. An event or a series can ask them to confirm it first, within 10 minutes or a time it sets. Its other
  rules are proposed here.
- **A host can promote someone from the waitlist by hand**, also when it's full. The app has no rule of its own for
  who's next.
- **Whether attendees see each other's names is a setting**, off unless it's turned on.
- **Repeating uses `RRULE`**, worked out with `rrule-temporal`. A series can move or end at another time, and another
  pattern is a new series.
- **Some series can only be booked as a whole.**
- **One date of anything that repeats can be moved or cancelled by itself**: a day of a workshop, a class on a snow day,
  which can be held again later, or one of several appointments.
- **Events carry the app's own data as `metadata`**, and can be searched.
- **A cancellation or a move says who did it, as in Cal.com**, and the app decides what to call them. What a rule ends
  by itself says which rule.
- **The first slot starts when the hours do**, and breaks next to each other add up.
- **Defaults and limits are the app's to change**, and documented as a TypeScript type.
- **Who sees and who changes someone's hours is the app's rule.**
- **Nobody starts with hours or a default schedule.** Someone sets their hours by making a schedule, and says whether
  it's the default. A change of hours sends a message.
- **A time is a `startTime` or an `endTime`**, as in Nylas, since `start` and `end` alone could mean anything. What was
  there before is `previousStartTime`, and what was first planned `originalStartTime`.
- **Names follow Nylas and Cal.com**, and Nylas when the two differ and its name is as clear, such as availability,
  `recurrence`, `status`, `requiresConfirmation`, `intervalMinutes`, `minimumBookingNotice` and `waitlisted`.
- **A length says its unit**, as in Nylas: `durationMinutes`, `intervalMinutes`, and a reminder's `minutesBeforeEvent`,
  with its `recipient`.
- **Availability can be asked for one person or several**, without an event type.
- **Visitors see who hosts**, by name and picture. A setting hides hosts' email addresses, as in Cal.com.
- **The ways to host are the ones Nylas and Cal.com have**, with `maxFairness` and round-robin groups. Nothing is picked
  at random, and there are no instant meetings.
- **Everyone's time zone is kept**, hosts' and attendees', and the app shows the times.
- **An answer to an invitation can have a comment**, and a maybe or a no can propose another time.
- **A comment or a reason is always optional**, for an invitation, an answer, a move or a cancellation.
- **A message says what was there before**: the event, the time, the place and someone's status.
- **What someone answers when they book is `additionalFields`**, as in Nylas, and every message has it for each person.
- **A host sees who each call is with**, with what they answered when they booked. Lists leave out what's cancelled.
- **Every change sends `updated`, and a move sends `rescheduled` as well**, for a booking, an event or a series.
- **A host can ask whoever booked to move**, with a maybe that keeps the old time or a no that frees it, and can propose
  a time.
- **An event type can narrow its hosts' hours**, such as demo calls only from 3 to 5.
- **Attendance is one mark for each person**: came or didn't. Reports are the app's.
- **A request waits until the start**, unless the app sets how long a host has.
- **Whoever booked can cancel from one date on.** The dates before it stay.
- **One call gives everyone in a list a place in a series**, at once. Who's in the list is the app's.
- **The event type sets how a call repeats**, and whoever books only how many times.
- **Booking an event or a series sends the time that was on screen**, so nobody gets another one without knowing.
- **An event says when it was first planned**, as `originalStartTime`, and a message only has the `previousStartTime`.
- **Time off is entered once**, as a stretch of days in someone's default schedule, and closes their other schedules
  too.
- **Lists say what the viewer can do**, so a page only shows buttons that work.
- **Every note is optional, and comes back from a hook**, whatever it was typed for.
- **Whether open times load again when someone comes back to the page is the app's choice.**
- **A history to read is the app's**, from the messages.
- **Tickets and checking them at the door are the app's.**
- **Someone's language is the app's, and so is the time zone they like.** A call takes a `timeZone` where it needs one.
- **Scheduling stays an API for building with**, closer to Nylas than to Cal.com, which is a whole app.
- **A host can book over a conflict**, also in their own calendar, after hours and in an event that's full.
- **Who someone brings is the app's**, answered in `additionalFields`. One booking is one person and one seat.
- **There are two limits for a day**: one for each event type, and one for everything someone hosts.
- **The app's rule for what someone sees can answer with a filter**, so the database does it and a page is full while
  there's more.
- **What can be worked out isn't saved**, except [a few copies](tables.md#whats-kept-twice) that a search needs.
- **An event has one timer**, for whatever comes first.
- **A calendar has its whole week before it shows anything**, and can move or cancel an event from the list.
- **A person's part in an event is one `role`**: `host` or `attendee`. The hooks add `isHost`.
- **How many are coming is counted each time**, as in Cal.com, and not kept on the event.
- **A series whose dates follow no rule** is made by rule, and its dates are then moved or cancelled.
- **Ready-made components come later.** The first version has hooks.
- **A reminder can come before the start or after the end.**
- **Lists sort with `sort` and `direction`**, as in GitHub's API.
- **Only `book` can be sent twice safely, with one key**, which only fits that booking. An event that's made twice
  because a connection dropped shows up twice, and a host cancels one.
- **An address stands for one thing.** One date of a booking has its own, and a whole series changes at the series.
- **A resource is whatever the app says it is**, such as a room. Scheduling keeps its hours and which events have it,
  and the app keeps everything else.
- **Event types, series and events each have their own resources.** An event starts with those of its series or event
  type, and can change alone.
- **Weekly hours are a schedule**, for a person and for a location.
- **An app without rooms or locations can ignore both.**

## Build order

One pull request each. [RESTful calls and more ways to find rows](api.md#what-core-needs) came to core before the first.
Better Booking gets a page for each part, so a real app uses it before the next one starts.

1. **Calls with one host**, which is built: schedules, event types, availability, booking, moving, asking to move,
   cancelling, bookings without an account, reminders and finding events. This replaces the mock in Better Booking.
2. **Several hosts**, which is built too: collective, round robin, fixed hosts, groups, swapping one, and when people
   are free without an event type. Tried with a team's booking page.
3. **Confirming requests**, which is built as well. Tried with approvals.
4. **Events that hosts make**, which is built too: seats, signing up, invitations, `attendeeIds`, answers and
   attendance. Tried with a class list and its sign-up and attendance pages, as are the two after it.
5. **Repeating**, which is built as well: series, changing one date, the whole series or from a date on, appointments
   that repeat, and series booked as a whole.
6. **Waitlist**, which is built too: for a date and for a series, confirming a place, promoting someone and closing it.
7. **Resources**, which is built as well: the hours of a location, and rooms on event types, series and events. Tried
   with a club that has two buildings.

**Then the calls apps make most were timed** with
[five years of a large organization](tables.md#on-each-kind-of-database) on D1, PostgreSQL and MySQL, and what was slow
was changed.
