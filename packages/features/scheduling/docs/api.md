# Scheduling API

39 calls a browser can make, as a RESTful API. Pages use the [hooks](hooks.md) or `client.scheduling`, and server code
uses `app.api.scheduling`. All of them reach the same calls.

The user chose a RESTful API on 2026-12-23, and [core learned it for this](#what-core-needs).

## The calls

Paths start at `/api/apps/scheduling`.

| Method and path                                               | Call                  | For                                                                                                                                                           | Answers                                                                              |
| ------------------------------------------------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `GET /event-types`                                            | `listEventTypes`      | Whoever can see them                                                                                                                                          | `eventTypes`, each with its `viewer`, `canCreate`, `cursor`                          |
| `POST /event-types`                                           | `createEventType`     | Managers                                                                                                                                                      | 201, `eventType`                                                                     |
| `GET /event-types/:eventTypeId`                               | `getEventType`        | Whoever can see it                                                                                                                                            | `eventType`, `viewer`                                                                |
| `PATCH /event-types/:eventTypeId`                             | `updateEventType`     | Managers                                                                                                                                                      | The same                                                                             |
| `GET /availability`                                           | `getAvailability`     | For an event type, whoever can book it, or can move the booking they name. For people and resources, members of their organization, and anyone for themselves | `slots`                                                                              |
| `GET /busy-times`                                             | `listBusyTimes`       | Members of the resources' organization                                                                                                                        | `busyTimes`, `cursor`                                                                |
| `GET /events`                                                 | `listEvents`          | Whoever can see them                                                                                                                                          | `events`, each with its `viewer`, `canCreate`, `cursor`                              |
| `POST /events`                                                | `createEvent`         | Managers                                                                                                                                                      | 201, `event`, `viewer`, `overlaps`, `seriesId`                                       |
| `GET /events/:eventId`                                        | `getEvent`            | Whoever can see it                                                                                                                                            | `event`, `viewer`                                                                    |
| `PATCH /events/:eventId`                                      | `updateEvent`         | Its hosts and managers. Adding a host takes a manager                                                                                                         | `event`, `viewer`, `overlaps`                                                        |
| `PUT /events/:eventId/cancellation`                           | `cancelEvent`         | Its hosts and managers                                                                                                                                        | `event`, `viewer`                                                                    |
| `POST /events/:eventId/invitations`                           | `invite`              | Its hosts and managers                                                                                                                                        | `bookings`, `alreadyIn`                                                              |
| `GET /events/:eventId/attendees`                              | `listAttendees`       | Its hosts and managers, and with `showAttendees` the people in it                                                                                             | `attendees`, `counts`, `cursor`                                                      |
| `PATCH /events/:eventId/attendees`                            | `markAttendance`      | Its hosts and managers                                                                                                                                        | `attendees`                                                                          |
| `GET /series`                                                 | `listSeries`          | Whoever can see them                                                                                                                                          | `series`, each with its `viewer`, and `cursor`                                       |
| `GET /series/:seriesId`                                       | `getSeries`           | Whoever can see it                                                                                                                                            | `series`, `viewer`                                                                   |
| `PATCH /series/:seriesId`                                     | `updateSeries`        | Its hosts and managers. Adding a host takes a manager                                                                                                         | `series`, `viewer`, `overlaps`                                                       |
| `PUT /series/:seriesId/cancellation`                          | `cancelSeries`        | Its hosts and managers                                                                                                                                        | `series`, `viewer`                                                                   |
| `POST /series/:seriesId/invitations`                          | `inviteToSeries`      | Its hosts and managers                                                                                                                                        | `bookings`, `alreadyIn`                                                              |
| `GET /series/:seriesId/attendees`                             | `listSeriesAttendees` | Its hosts and managers, for a series [booked as a whole](spec.md#a-series-booked-as-a-whole)                                                                  | `attendees`, `counts`, `cursor`                                                      |
| `POST /series/:seriesId/attendees`                            | `addSeriesAttendees`  | Its hosts and managers                                                                                                                                        | `bookings`, `alreadyIn`, `noRoom`                                                    |
| `GET /bookings`                                               | `listBookings`        | Whoever can see them                                                                                                                                          | `bookings`, each with its `booking`, `events` and `viewer`, and `cursor`             |
| `POST /bookings`                                              | `book`                | Whoever can book                                                                                                                                              | 201, `booking`, `events`, `key`, `overlaps`                                          |
| `GET /bookings/:bookingId`                                    | `getBooking`          | Whoever can see it                                                                                                                                            | `booking`, `events`, `viewer`                                                        |
| `PATCH /bookings/:bookingId`                                  | `updateBooking`       | Whoever booked, hosts and managers                                                                                                                            | The same, and the new `key` when the `email` changed and the caller used the old one |
| `PUT /bookings/:bookingId/cancellation`                       | `cancelBooking`       | Whoever booked, hosts and managers                                                                                                                            | The same                                                                             |
| `PUT /bookings/:bookingId/decision`                           | `answerRequest`       | Its hosts and managers                                                                                                                                        | The same                                                                             |
| `PUT /bookings/:bookingId/answer`                             | `answerInvitation`    | Whoever was invited                                                                                                                                           | The same                                                                             |
| `PUT /bookings/:bookingId/promotion`                          | `promoteBooking`      | Its hosts and managers                                                                                                                                        | The same                                                                             |
| `PUT /bookings/:bookingId/events/:eventId/time`               | `rescheduleBooking`   | Whoever booked, hosts and managers                                                                                                                            | The same, and the `overlaps`                                                         |
| `PUT /bookings/:bookingId/events/:eventId/reschedule-request` | `requestReschedule`   | Its hosts and managers                                                                                                                                        | The same                                                                             |
| `PUT /bookings/:bookingId/events/:eventId/cancellation`       | `cancelBookingEvent`  | Whoever booked, hosts and managers                                                                                                                            | The same                                                                             |
| `PUT /bookings/:bookingId/events/:eventId/answer`             | `answerBookingEvent`  | Whoever the booking is for                                                                                                                                    | The same                                                                             |
| `PUT /bookings/:bookingId/events/:eventId/promotion`          | `promoteBookingEvent` | Its hosts and managers                                                                                                                                        | The same                                                                             |
| `GET /schedules`                                              | `listSchedules`       | Whoever can see that person's hours, or those of [the locations](spec.md#hours-of-a-location)                                                                 | `schedules`, `canManage`                                                             |
| `POST /schedules`                                             | `createSchedule`      | Whoever can change those hours                                                                                                                                | 201, `schedule`                                                                      |
| `GET /schedules/:scheduleId`                                  | `getSchedule`         | Whoever can see those hours                                                                                                                                   | `schedule`, `canManage`                                                              |
| `PATCH /schedules/:scheduleId`                                | `updateSchedule`      | Whoever can change those hours                                                                                                                                | `schedule`                                                                           |
| `DELETE /schedules/:scheduleId`                               | `deleteSchedule`      | Whoever can change those hours                                                                                                                                | 204                                                                                  |

Eight more are for server code only: `createResource`, `updateResource`, `deleteResource`, `getBookingKeys`, `moveUser`,
`removeUser`, `removePerson` and `removeOrganization`.

### What they take

[The spec](spec.md) shows what most calls take. These are the ones it doesn't:

| Call                                       | Takes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `getAvailability`                          | `{ eventTypeId, from, to, hostId?, resourceIds?, attendeeIds?, bookingId?, eventId? }`, with one `eventTypeId` or a list of them, or `{ userIds?, resourceIds?, from, to, durationMinutes? }` with at least one of the first two. For an event type, `hostId` and `resourceIds` are for hosts and managers                                                                                                                                                                                                   |
| `book`                                     | One of [these](spec.md#booking), with `name?`, `email?`, `timeZone?`, `additionalFields?`, `person?`, `waitlist?` and `skipTaken?`. For hosts and managers also `resourceIds?`, for [another room](spec.md#resources), and `allowConflicts?`, to [book over something else, or in a full series](spec.md#booking-over-a-conflict)                                                                                                                                                                            |
| `listBusyTimes`                            | `{ resourceIds, from, to, cursor? }`, for when [rooms are taken or closed](spec.md#resources), with up to 100 of them                                                                                                                                                                                                                                                                                                                                                                                        |
| `listEventTypes`                           | `{ resourceId?, isArchived?, orgId?, limit?, cursor? }`. With a `resourceId`, those that use it                                                                                                                                                                                                                                                                                                                                                                                                              |
| `listSchedules`                            | `{ userId?, orgId? }`. Without a `userId`, it's the caller's own. With `null`, it's every location's, and server code can name the `orgId`                                                                                                                                                                                                                                                                                                                                                                   |
| `createSchedule`                           | `{ name, timeZone, hours, isDefault, overrides?, maxPerDay?, userId? }`, with `hours` such as `{ MO: [["09:00", "17:00"]] }` and `overrides` such as `[{ date: "2027-12-25", hours: [] }]`, or with `from` and `to` in place of `date` for [several days](spec.md#time-off), and a `note?`. [`maxPerDay`](spec.md#how-many-a-day) is for everything they host. With `userId: null` it's [a location's](spec.md#hours-of-a-location), without `isDefault` and `maxPerDay`, and server code can add an `orgId` |
| `createEventType`, `createEvent`           | Their [settings](spec.md#settings), with `hosts` as `[{ userId }]`. For an event type, each host can also have [`isFixed` or `group`](spec.md#who-hosts), and a `scheduleId`, and its `hours` are as in `createSchedule`. `createEvent` also takes `allowConflicts?`, for [a resource that's taken or closed](spec.md#resources), and, when it repeats, `resourcesByDate?`, as `[{ date, resourceIds }]`. Server code can add an `orgId`, to say which organization it's for                                 |
| `updateEvent`                              | `{ eventId, status?, reason?, allowConflicts? }` and the settings to change, except `recurrence` and `excludedDates`. `status` is only ever `scheduled`, which [brings a cancelled event back](spec.md#moving-changing-and-cancelling)                                                                                                                                                                                                                                                                       |
| `updateSeries`                             | `{ seriesId, fromEventId?, reason?, allowConflicts?, resourcesByDate? }` and the settings to change. A `recurrence` can only change [when it ends](spec.md#changing-a-series)                                                                                                                                                                                                                                                                                                                                |
| `cancelSeries`                             | `{ seriesId, fromEventId?, reason? }`                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `addSeriesAttendees`                       | `{ seriesId, people }`, to [give everyone in a list a place](spec.md#adding-people-to-a-series). Each of `people` is `{ userId }` or `{ name, email? }`, with `timeZone?` and `additionalFields?`. `alreadyIn` has those who had a place, an invitation or a request, and `noRoom` those who didn't fit, as they were sent. A longer list than [fits in one change](spec.md#big-changes) is `INVALID_INPUT`                                                                                                  |
| `invite`, `inviteToSeries`                 | `people` as `[{ userId }]` or `[{ name?, email }]`, with an `eventId`, or a `seriesId` and `fromEventId?`, and a `comment?` for all of them. `alreadyIn` has those who had a place or an invitation, as they were sent. A longer list than [fits in one change](spec.md#big-changes) is `INVALID_INPUT`                                                                                                                                                                                                      |
| `listEvents`, `listSeries`, `listBookings` | Their [filters](spec.md#finding-events), with `sort?`, which is always `startTime`, `direction?` as `asc` or `desc`, `limit?` and `cursor?`                                                                                                                                                                                                                                                                                                                                                                  |
| `updateBooking`                            | `{ bookingId, name?, email?, timeZone?, additionalFields? }`                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `rescheduleBooking`                        | `{ bookingId, eventId, startTime, reason? }` for an appointment, or `{ bookingId, eventId, toEventId, startTime?, reason? }` for another date of the same series, with the `startTime` the page showed. `eventId` is the date that moves, also when there's only one. Hosts and managers can add `allowConflicts?`                                                                                                                                                                                           |
| `requestReschedule`                        | `{ bookingId, eventId, answer, comment?, proposedTime? }`, where a [`maybe` keeps the old time and a `no` frees it](spec.md#when-a-host-needs-another-time)                                                                                                                                                                                                                                                                                                                                                  |
| `cancelBooking`                            | `{ bookingId, fromEventId?, reason? }`, for every date that can still be cancelled, or [from one date on](spec.md#cancelling-the-rest)                                                                                                                                                                                                                                                                                                                                                                       |
| `cancelBookingEvent`                       | `{ bookingId, eventId, reason? }`, for one date                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `promoteBooking`, `promoteBookingEvent`    | `{ bookingId }`, and for one date its `eventId`, to give someone a place [from the waitlist](spec.md#promoting-someone)                                                                                                                                                                                                                                                                                                                                                                                      |
| `answerRequest`                            | `{ bookingId, requestId, status, reason? }`, with `status` as `confirmed` or `declined`                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `answerInvitation`                         | `{ bookingId, answer, comment?, proposedTime?, timeZone? }`, for every date ahead that they were invited to or offered a place on                                                                                                                                                                                                                                                                                                                                                                            |
| `answerBookingEvent`                       | `{ bookingId, eventId, answer, comment?, proposedTime?, timeZone? }`, for one date                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `getBookingKeys`                           | `{ bookingIds }`, up to 100. It returns `keys`, with each booking's `key` under its id. One that isn't there is left out                                                                                                                                                                                                                                                                                                                                                                                     |
| `createResource`                           | `{ scheduleId?, orgId? }`, for [a room or anything like it](spec.md#resources). It returns the `resource`. Without a `scheduleId` it's always open                                                                                                                                                                                                                                                                                                                                                           |
| `updateResource`                           | `{ resourceId, scheduleId }`, with another location's hours, or `null` for always open. It returns the `resource`                                                                                                                                                                                                                                                                                                                                                                                            |
| `deleteResource`                           | `{ resourceId }`. It's a `CONFLICT` while an event type that isn't archived, or a series or event that isn't over, has it                                                                                                                                                                                                                                                                                                                                                                                    |

Every call that whoever booked can make takes the booking's `key` too, `listAttendees` included.

**Only server code can send an `orgId` to `createEventType`, `createEvent`, `createResource` and, for a location's,
`createSchedule`**, such as when a job sets up a new organization. From a browser, it's always the organization the
caller is acting in, and sending one is `INVALID_INPUT`.

## What comes back

Besides ids, dates and [settings](spec.md#settings):

| Record               | Has                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `slot`               | `startTime`, `endTime`, and for an event type its `eventTypeId` and `seatsLeft`                                                                                                                                                                                                                                                                                                                                                                                       |
| `event`              | `orgId`, `status`, `reason`, `endedBy`, `startTime`, `endTime`, `originalStartTime`, `timeZone`, `sequence`, `updatedAt`, `hosts`, `seatsLeft`, `coming`, `waitlisted`, `seriesId`, `bookedAsWhole`, `metadata`, and the [`booking`](spec.md#finding-events) that made it                                                                                                                                                                                             |
| `series`             | `orgId`, `status`, `recurrence`, `excludedDates`, `startTime`, `timeZone`, `updatedAt`, `firstStartTime`, `lastStartTime`, `bookedAsWhole`, and `seatsLeft` and `waitlisted` when it is                                                                                                                                                                                                                                                                               |
| `resource`           | `orgId` and `scheduleId`                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `booking`            | `orgId`, `status`, `userId`, `name`, `email`, `timeZone`, `isInvited`, `invitationComment`, `requestId`, `additionalFields`, `updatedAt`, and, for a series booked as a whole, `waitlistPosition`, `answerBy`, `reason` and `endedBy`                                                                                                                                                                                                                                 |
| A booking's `events` | Each event, with this booking's `status`, `reason` and `endedBy` in it, `waitlistPosition`, `answerBy`, `answer`, `comment`, `proposedTime`, `rescheduleRequest`, `attended`, and `canReschedule` and `canCancel` for that date                                                                                                                                                                                                                                       |
| `attendee`           | `name`, `status`, `bookingId`, `userId`, `email`, `timeZone`, `isInvited`, `additionalFields`, `answer`, `comment`, `proposedTime`, `answeredBefore`, `attended`, `waitlistPosition` and `answerBy`                                                                                                                                                                                                                                                                   |
| `counts`             | `status`, `answer` and, for one event, `attended`, each with how many people there are, such as `{ answer: { yes: 14, maybe: 5, no: 1, none: 3 } }`. `answer` and `attended` count whoever is part of it, and `status` everyone. `null` after the first page, and for someone who isn't a host or manager                                                                                                                                                             |
| `viewer`             | The caller's `bookingId` and `role`, each `null` for someone who's only looking, and what they can do: `canBook`, with a `cannotBookReason` when they can't, `canJoinWaitlist`, `canManage`, `canReschedule`, `canCancel`, `canDecide`, `mustAnswer`                                                                                                                                                                                                                  |
| `overlaps`           | What the hosts and the resources already have at that time, each with its `userId` or `resourceId`, its `startTime` and `endTime`, and the `eventId` and `title`. Those are `null` when it came from `getBusyTimes`, when the resource is closed then, and when the caller can't see that event or where it is. `forEventId` is the event it's in the way of, such as one date of a series. It's empty when they're free, and for someone who isn't a host or manager |

- **`role` is `host` or `attendee`.** Lists of people don't need it, since hosts are always in `hosts`.
- **For someone who isn't a host or manager, an `attendee` has only `id` and `name`.** The rest is `null`, and only
  `search` can be used. Someone invited with only an address has no `name`, and nobody sees the address in its place.
- **An event's `booking` is the whole record**, or `null` for someone who can't see it, for an event a host made, and
  for one with a `capacity`. A booking's own `events` leave it out, since it's right beside them.
- **`cannotBookReason` says why `canBook` is false**, so a page can say "Sign-up has closed" in its own words:

  | `cannotBookReason`   | When                                                                                          |
  | -------------------- | --------------------------------------------------------------------------------------------- |
  | `cancelled`          | It was cancelled                                                                              |
  | `alreadyBooked`      | They have a place in it, or in every date that's left                                         |
  | `bookedAsWhole`      | It's one date of a series that's only [booked as a whole](spec.md#a-series-booked-as-a-whole) |
  | `notAllowed`         | The app's `canBook` says no, or someone else booked this time for themselves                  |
  | `archived`, `paused` | The event type takes no new bookings                                                          |
  | `started`, `ended`   | It's under way, or a series has no dates left                                                 |
  | `notOpenYet`         | It's before its `opensAt`                                                                     |
  | `closed`             | It's after its `closesAt`, or later than its `minimumBookingNotice` allows                    |
  | `full`               | Every place is taken. `canJoinWaitlist` says whether they can wait                            |

  It's the first of these that holds. On a booking it's `null`, since that's booked already.

- On an event type, only `canBook` and `canManage` can be true, and `bookingId` is `null`.
- **`canBook` is about booking without `allowConflicts`**, so it's false once an event is full. A host or manager can
  still add someone then, so a page that lets them checks for the `role` `host`, or `canManage`.
- **What someone can do is worked out for each answer**, from the app's rules and the settings, and never saved.
- **In every list of bookings, events, series and event types, each one has its own `viewer`**, the same as on its own
  page, since a list can mix what someone booked with what they host.
- **`canCreate` says whether the caller can make an event, or an event type, that they host themselves.** `canManage` in
  `listSchedules` and `getSchedule` says whether they can change those hours.
- On an event or a series, `canReschedule`, `canCancel` and `mustAnswer` are about the caller's booking. The first two
  are true when at least one of its dates still can. What was cancelled already offers neither, although `cancelBooking`
  still takes it, so someone can make sure that they aren't brought back with it.
- **`reason` is what someone typed when it was last moved, declined or cancelled**, or `null`. An event also has what a
  host typed with any other change, such as a new address. **`endedBy` says
  [who or what ended it](spec.md#who-or-what-ended-it)**, as `{ type, userId, name, rule }`, or `null` when nothing did.
  `type` is `attendee`, `user`, `app` or `system`, and `rule` is `noAnswer`, `notConfirmed`, `waitlistClosed` or
  `removed`.
- **`updatedAt` says when an event type, an event, a series or a booking last changed.** A booking's also counts its
  dates, such as an answer, or a host who marks that someone came. An event's is about the event, not who joins it.
- **`invitationComment` is what a host wrote with the last invitation**, such as "Bring an apron", and `null` for
  someone who booked. `comment` is what they answered.
- **`originalStartTime` is the start a series' rule gave that date**, and stays when only that date moves. It's `null`
  for an event that isn't part of a series.
- **`hosts`, on an event type, an event and a series, have a `userId`, `name`, `image`, `email` and `timeZone`.**
  Anything that isn't known is `null`.
- **A host's `email` and `timeZone` are `null` for someone who's only looking.** People with a place or an invitation
  get both, and with `hideHostEmail` only the `timeZone`. Hosts and managers always get both.
- On an event type, hosts and managers also get each host's `isFixed`, `group` and `scheduleId`.
- **Every person has a `timeZone`, and every time is in UTC**, so a page can show
  [anyone their own time](spec.md#time-zones).
- **`proposedTime` is `{ startTime, endTime }`**, or `null`. It's `INVALID_INPUT` with a `yes`, in the past, from
  someone who wasn't invited, or in `answerInvitation` when the invitation is for several dates.
- **`rescheduleRequest` is a host's `{ answer, comment, proposedTime }`** when they've asked to move that date, and
  `null` once it's moved, kept or cancelled for good. Until then `mustAnswer` and `canReschedule` are true for whoever
  booked. After a `no`, that date is `cancelled`, or `declined` when no host had confirmed it.
- An `email` can be `null`, for someone a host booked without one.
- `waitlistPosition` is someone's place in the waitlist, such as 2, and `null` when they aren't waiting.
- In a list, a booking has up to 10 of its dates. **The first is the one it was found by**, such as the date that a
  filter matched. Then come the ones after it in the list's order, so earlier and earlier with `direction: "desc"`, and
  then its others. `getBooking` has them all.

A booking has a `status` on each date:

| Status       | Means                                                                                                                       |
| ------------ | --------------------------------------------------------------------------------------------------------------------------- |
| `confirmed`  | They have a place                                                                                                           |
| `offered`    | A place from the waitlist is held for them until `answerBy`                                                                 |
| `pending`    | A host hasn't answered yet                                                                                                  |
| `waitlisted` | They're on the waitlist                                                                                                     |
| `invited`    | A host invited them, and they haven't said yes. A no or maybe is in `answer`                                                |
| `declined`   | A host said no, or nobody answered in time                                                                                  |
| `cancelled`  | They gave it up, the event was cancelled, or the waitlist closed. `endedBy` says which, and `reason` has what someone typed |

The booking's own `status` is the first of these that any of its dates has. In a series booked as a whole it's their
place in the series, so someone who leaves part-way is `cancelled`, and the dates they were there for stay `confirmed`.
In a booking's `events`, `status`, `reason` and `endedBy` are the booking's, not the event's. When the event was moved
or cancelled while they were still in it, `reason` is the event's, and after a cancellation `endedBy` is too.

### In a message

[Every message](spec.md#messages) has core's `id`, `type` and `createdAt`, and the `actor` and `author` who did it.
Without an `actor`, it was a timer, the app's server, or someone without an account. `endedBy` and `rescheduledBy` say
which. The rest is in `data`, made of the records above:

| In `data`  | Has                                                                                                                                                                                                                                                                                              |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `booking`  | Everything in the record                                                                                                                                                                                                                                                                         |
| `events`   | Each of a booking's events, with `canReschedule` and `canCancel` for whoever booked, so an email knows which links to show                                                                                                                                                                       |
| `event`    | Everything in the record, its `booking` included, with its `title`, `description`, `location`, `resourceIds`, `eventTypeId`, `seriesId` and `metadata`, and all its `hosts` with their addresses, whatever `hideHostEmail` says                                                                  |
| `series`   | Everything in the record, and its `hosts` in the same way                                                                                                                                                                                                                                        |
| `people`   | Everyone to tell besides the hosts, each with a `bookingId`, `userId`, `name`, `email`, `timeZone`, `status`, `additionalFields`, `canReschedule` and `canCancel`, and in a message about a series the `eventIds` of their dates. For a call someone booked, that's them and whoever was invited |
| `schedule` | `userId`, or `null` and the `orgId` for a location's, `name`, `timeZone`, `hours`, `overrides`, `maxPerDay` and `isDefault`                                                                                                                                                                      |

- **`additionalFields` is what that person's booking has**, and `null` for someone who was invited, who filled in
  nothing.
- **Dates are ISO text in UTC**, as in any answer.
- **It has what [Nylas](https://developer.nylas.com/docs/reference/notifications/scheduler/booking-created/) and
  [Cal.com](https://cal.com/help/webhooks) send**: the title, time, place, people with their time zones, answers to the
  app's questions in `additionalFields`, the reason, and the time, place and status before. They also put in each
  person's language. An app that writes in several keeps it in the booking's `additionalFields`.
- **`location` isn't for everyone in `people`.** Someone still waiting for a yes
  [doesn't get it](spec.md#the-apps-rules), and their `status` says so.

## One request

```http
POST /api/apps/scheduling/bookings
Content-Type: application/json
Idempotency-Key: 7d1f…

{ "eventTypeId": "k3v9", "startTime": "2027-01-05T09:00:00Z", "name": "Sam Reyes", "email": "sam@client.example",
  "additionalFields": { "topic": "Pricing" } }
```

```http
201 Created
Location: /api/apps/scheduling/bookings/b7f2

{ "booking": { "id": "b7f2", "status": "confirmed" },
  "events": [{ "startTime": "2027-01-05T09:00:00.000Z" }], "key": "…" }
```

The answers here are shortened.

## Rules

- **An address stands for one thing.** `/bookings/b7f2` is a booking with all its dates, and
  `/bookings/b7f2/events/e2c8` is one of them. `/series/s9m3` is a series, and `/events/e2c8` is one date of it.
- **Reading never changes anything**, so a `GET` can be repeated or loaded ahead of time.
- **A `PUT`, `PATCH` or `DELETE` can be sent again safely.** Cancelling twice, answering a request or an invitation the
  same way twice, taking a held place twice, or moving a call to the time it already has, changes nothing the second
  time and tells nobody twice. Moving a date can give it another `eventId`, and the same move sent to the old address
  again finds it already done. Two calls are `NOT_FOUND` the second time. A schedule that was deleted is gone. And a new
  `email` sent with the booking's `key` makes the old key stop working, so the app emails the new link on
  `booking.updated`.
- **`book` can be sent again with the same `Idempotency-Key`**, a random UUID that the hooks add. It answers with the
  first booking, `key` included, and tells nobody twice. The same key with another request is a `CONFLICT`, as in
  Cal.com. Only `book` has one, since a second booking takes another host or seat, and the person who made it may not
  notice. Without it, a second `POST` makes a second booking.
- **Any other `POST` sent twice makes two**, such as an event that's on the calendar twice. A host sees that and cancels
  one. Inviting someone who's already in changes nothing, so `invite` and `inviteToSeries` answer 200, with who was
  `alreadyIn`.
- **Dates in an answer are always moments**, as ISO text in UTC. `createEvent`, `updateEvent` and `updateSeries` take a
  `startTime` either as a moment, or as local time without a zone, such as `2027-01-12T18:00`, which is read in the
  event's `timeZone`.
- **Joining a waitlist is a booking too.** `POST /bookings` with `waitlist: true` answers 201, with the `status`
  `waitlisted` when there's no place yet.
- **A booking's `key` goes in the `Booking-Key` header**, never in one of these addresses, which end up in logs and a
  browser's history. The app's own link can carry it [after a `#`](spec.md#people-without-an-account).
- **Cancelling isn't a `DELETE`.** The booking can still be read, with its reason.
- A `GET` takes its input from the address, such as `?userIds=ada&userIds=grace&from=2027-01-05T00:00:00Z`, or
  `?search=pottery&metadata={"level":"beginner"}`, URL-encoded. The latest first is `?sort=startTime&direction=desc`,
  and whoever hasn't answered an invitation is `?status=invited&answer=none`.
- **A name or email someone searches for does end up in those logs**, with `listBookings`, `listAttendees` or
  `listSeriesAttendees`. An app that can't have that searches from its own server code, with `app.api` and the
  `request`.

## Errors

An error is `{ "error": { "code", "message", "issues" } }`, as in the other features.

| Status and code       | When                                                                                                                                                                                                                                                  |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 400 `INVALID_INPUT`   | Something's missing or wrong. `issues` says which field, such as `additionalFields.topic` or `recurrence`                                                                                                                                             |
| 401 `UNAUTHENTICATED` | Nobody is signed in, and it needs someone, or isn't there for visitors to see. Signing in could help                                                                                                                                                  |
| 403 `FORBIDDEN`       | They can see it, and can't do this                                                                                                                                                                                                                    |
| 404 `NOT_FOUND`       | It isn't there, or they can't know that it is. A booking gives this to someone who isn't signed in too, since it takes its `key`                                                                                                                      |
| 409 `TAKEN`           | The time was just taken, or a host or a resource was. Also when a resource is closed then                                                                                                                                                             |
| 409 `FULL`            | The event or series is full, or its waitlist is when they asked to wait                                                                                                                                                                               |
| 409 `CLOSED`          | Booking isn't open now, or it's too late to move, cancel or answer. Also when someone asks to wait for a full one whose waitlist has closed                                                                                                           |
| 409 `CONFLICT`        | Anything else that has changed, such as an old `requestId`, one date of a series that's only booked as a whole, an event that moved since the page showed it, one too busy to join right now, or an `Idempotency-Key` that belongs to another booking |
| 415                   | A write that isn't JSON, which is how a form on another site would look                                                                                                                                                                               |
| 429 `RATE_LIMITED`    | The app's own limit, from `hooks.before`                                                                                                                                                                                                              |

For several dates, `issues` has one for each, with the `eventId`, or the `startTime` of an open slot or a new date, as
its `path`. When it's about a resource, the `resourceId` comes after it, and the issue's `reason` is `taken` or
`closed`. Only hosts, managers and the app's server are told about resources.

## What was tested

The prototype served an earlier version of this contract, with 25 calls and some other names, from a running app. These
were checked:

- every call a browser can make has exactly one method and path, and no path has a verb in it
- a `GET` writes nothing to the database, and everything it takes fits in an address
- a `POST` that makes something with an address of its own answers 201, and a new booking's `Location` leads to it
- a repeated `PUT` and `PATCH` gives the same answer
- 400, 401, 403, 404, 405, 409 and 415 come back when they should
- a booking's key is refused in the address, and never shown by `getBooking`

**The real calls are tested the same way**, over HTTP with their own methods and paths.

## What core needs

All of this is in core now, for any feature to use. [RESTful calls](../../../core/better-apps/README.md#restful-calls)
and [how rows are found](../../../adapters/database-drizzle/README.md#behavior) have the details.

**1. RESTful calls.** A feature has one list of its paths, which the server and the browser share. Part of scheduling's:

```ts
// @better-apps/scheduling/http, with no server code in it
export const schedulingHttp = {
  getEvent: { method: "GET", path: "/events/:eventId" },
  getBooking: { method: "GET", path: "/bookings/:bookingId", headers: { key: "booking-key" } },
  listEvents: { method: "GET", path: "/events", query: { mine: "boolean", limit: "number", metadata: "json" } },
  getAvailability: {
    method: "GET",
    path: "/availability",
    query: {
      eventTypeId: "list",
      userIds: "list",
      resourceIds: "list",
      attendeeIds: "list",
      durationMinutes: "number"
    },
    headers: { key: "booking-key" }
  },
  cancelBookingEvent: {
    method: "PUT",
    path: "/bookings/:bookingId/events/:eventId/cancellation",
    headers: { key: "booking-key" }
  },
  book: {
    method: "POST",
    path: "/bookings",
    created: "/bookings/:booking.id",
    headers: { idempotencyKey: "idempotency-key" }
  }
} as const satisfies FeatureHttp
```

- The feature passes it to `defineFeature({ http })`, and the app passes it once to its client:
  `createBetterAppsClient<typeof app>({ http: { scheduling: schedulingHttp } })`. The client has only types from the
  server, so it can't know the paths by itself. TypeScript asks for the list when it's missing.
- **`client.scheduling.getEvent({ eventId })` and the hooks look the same as in the other features.** Only what travels
  is different.
- A `GET` or `DELETE` takes its input from the address, and the others from JSON. An address carries only text, and a
  schema can check a value but not say which type it wants. So `query` names the inputs that aren't text. `metadata`
  then keeps its numbers, and its yes and no, and a search for `2027` stays text.
- `created` answers 201 with `Location`, filled in from the output. A call that returns nothing answers 204.
- **Every answer to a call in the list has `Cache-Control: private, no-store`**, so a shared cache never gives one
  person's answer to another.
- `client()` in `@better-apps/tanstack-start` runs on the server, so it reads each feature's `http` from the app and
  needs nothing passed.

**2. Finding rows by a value inside a `json` column**, such as
`{ field: "metadata", path: "level", value: "beginner" }`. A booking's `additionalFields` are found the same way.

**3. Text search without D1's limit.** `LIKE` takes a pattern of at most 50 bytes on D1, so pasting a long email address
failed there. On SQLite, `contains` compares with `instr` instead.

**4. A condition on the row that another one points to.** To find bookings by their event's `metadata`, or by their
series, a list has a condition such as this one, which becomes a part of the same query:

```ts
{
  field: "eventId",
  matches: [{ field: "metadata", path: "studio", operator: "in", value: ["downtown"] }]
}
```

With a `from`, it goes by the rows that point to this one, such as an event's by who's in it.

On SQLite, with 12,000 made-up bookings ahead, a page of 50 took about 20 ms, and looking through all of them for
nothing 25 ms.

**5. Several ways to match in one query.** What someone can see is what they booked, what they host, or what the app's
rule lets through. A read takes a list of conditions for each as `matchAny`, and joins them with a `UNION`, so each uses
its own index. On SQLite, with 20,000 made-up bookings ahead, that took under 1 ms for someone's own or a host's.
Written with `OR`, the same list took up to 38 ms.

**6. A unique rule with a column that can be empty.** Any number of rows can leave it empty, and no two can have the
same value. So the numbers that stop a double booking need no extra column.
