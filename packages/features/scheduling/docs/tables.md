# Scheduling tables

Thirteen tables. This page has the diagram, the one rule that stops double booking, and what was tested.

```mermaid
erDiagram
  eventType ||--|{ eventTypeHost : "is hosted by"
  schedule |o--o{ eventTypeHost : "gives hours to"
  eventType |o--o{ scheduledEvent : "is booked as"
  eventType |o--o{ eventSeries : "can repeat as"
  eventSeries ||--|{ eventSeriesHost : "gives new dates to"
  eventSeries |o--o{ scheduledEvent : "has dates"
  eventSeries |o--o{ booking : "has a place for"
  scheduledEvent |o--|{ eventAttendee : "has hosts and attendees"
  booking |o--|{ eventAttendee : "holds places for"
  eventType |o--o{ eventLog : "remembers"
  scheduledEvent |o--o{ eventLog : "remembers"
  eventSeries |o--o{ eventLog : "remembers"
  booking |o--o{ eventLog : "is remembered in"
  schedule |o--o{ eventType : "gives a location's hours to"
  schedule |o--o{ resource : "gives hours to"
  eventType ||--o{ eventTypeResource : "uses"
  resource ||--o{ eventTypeResource : "is used by"
  eventSeries ||--o{ eventSeriesResource : "gives new dates"
  resource ||--o{ eventSeriesResource : "is used by"
  scheduledEvent ||--o{ eventResource : "takes"
  resource ||--o{ eventResource : "is taken by"

  schedule {
    string id PK
    string userId "empty for a location's"
    string orgId "only for a location's"
    string name "such as Working hours"
    string timeZone
    json hours
    json overrides
    number maxPerDay "of everything they host"
    string defaultKey UK "one default per person"
  }
  eventType {
    string id PK
    string orgId
    string title
    string scheduleId FK "a location's hours"
    json settings
    json metadata
    string createdBy
    date archivedAt
    date updatedAt
  }
  eventTypeHost {
    string id PK
    string eventTypeId FK
    string userId
    string scheduleId FK "empty: their default"
    boolean isFixed "in every event"
    string group "one is picked from each"
    date lastTurnAt
  }
  eventSeries {
    string id PK
    string orgId
    string eventTypeId FK
    string title
    string description
    string startTime "local time the rule starts at"
    string timeZone
    string recurrence "RRULE"
    list excludedDates "days it leaves out"
    string status
    string plannedUntil "the rule's last day so far"
    boolean bookedAsWhole
    json settings
    json metadata
    string createdBy
    date firstStartTime
    date lastStartTime
    date nextDueAt "when its timer runs"
    number lastNumber
    date updatedAt
  }
  eventSeriesHost {
    string id PK
    string seriesId FK
    string userId
  }
  scheduledEvent {
    string id PK
    string orgId
    string eventTypeId FK
    string seriesId FK
    number position
    date originalStartTime "when the rule planned it"
    string status
    string title
    string description
    date startTime
    date endTime
    string timeZone "the one it was set in"
    json settings "its own copy"
    json metadata
    string createdBy "empty when a booking made it"
    string reason "what a host typed"
    string endedBy "attendee, user, app or a rule"
    string endedById "their user id"
    list changedAlone
    date nextDueAt "when its timer runs"
    number lastNumber
    date updatedAt
  }
  booking {
    string id PK
    string seriesId FK "only when booked as a whole"
    string key UK "opens it without an account"
    string idempotencyKey UK "sent twice, booked once"
    string requestId "to join a whole series"
    number lastNumber
    string status "in a whole series"
    string userId
    string name
    string email
    string timeZone "where they are"
    boolean isInvited
    number waitNumber "on the waitlist of a whole series"
    date answerBy "an offered place in one"
    string reason "for leaving one"
    string endedBy "attendee, user, app or a rule"
    string endedById "their user id"
    json additionalFields "answers to the app's questions"
    date updatedAt
  }
  eventAttendee {
    string id PK
    string eventId FK "empty: only keeps a number"
    string bookingId FK "empty for a host"
    string orgId "the event's"
    date startTime "the event's"
    string eventTypeId "the event's"
    string role "host or attendee"
    string status
    string userId
    string email "of anyone without an account"
    string answer
    string comment "with their answer"
    date proposedStartTime "another time they'd like"
    date proposedEndTime
    date answeredAt
    number waitNumber "on the waitlist of this date"
    string requestId "the last one it was in"
    date answerBy "a request or an offer"
    string reason
    string endedBy "attendee, user, app or a rule"
    string endedById "their user id"
    boolean attended
    date busyFrom
    date busyTo
    number busyNumber
    date updatedAt
  }
  resource {
    string id PK
    string orgId
    string scheduleId FK "empty: always open"
    number lastNumber
  }
  eventTypeResource {
    string id PK
    string eventTypeId FK
    string resourceId FK
  }
  eventSeriesResource {
    string id PK
    string seriesId FK
    string resourceId FK
  }
  eventResource {
    string id PK
    string eventId FK
    string resourceId FK
  }
  eventLog {
    string id PK
    string eventTypeId FK
    string eventId FK
    string seriesId FK
    string bookingId FK "whose place it was about"
    string logKey UK "event, event type, series, booking or resource, and number"
    string changedBy "attendee, user, app or a rule"
    string userId "who did it"
    string type
    json details "before and after"
    date createdAt
  }
```

- **`eventAttendee` holds hosts too**, as Google Calendar does with an event's organizer. Its `role` says which someone
  is: `host` or `attendee`. So one lookup finds everything that keeps a person busy: what they host, and what they said
  yes to. It's also what availability of people reads.
- **`eventSeriesHost` is who a series' new dates get.** It's a table so the series one person hosts can be found, as
  `listSeries` does with a `hostId`. It has no calls of its own: `hosts` in `createEvent`, `updateSeries` and every
  answer reads and changes it.
- **A [resource](spec.md#resources) has no name here.** The app has a record of its own for it, such as its room, and
  keeps the resource's id there. Rooms at one location share that location's `schedule`.
- **An event type, a series and an event each have their own links to resources**, as they have their own hosts. An
  event type's are read for open slots, before there's an event. A series' are what its new dates get. An event's are
  what's taken, and the only ones that keep a resource busy: from its `startTime` to its `endTime`, unless it's
  cancelled.
- **A `schedule` is a person's or a location's.** A person has the same ones in every organization, so theirs has a
  `userId` and no `orgId`. A location's has an `orgId` and no `userId`, and that's how the two are told apart. In an app
  without organizations, its `orgId` is empty text.
- **`lastTurnAt` is when a host was last picked.** Round robin reads it for turns, `maxFairness` for who shows no slots,
  and groups for their own turns. It's the `createdAt` of their row in that event, to the millisecond. Everyone in a
  booking gets the same moment, which is later than the last turn of each, also when servers' clocks differ. When a call
  is cancelled or goes to another host, it's set back to when the host got the newest one they still have of that type,
  which is one lookup in `eventAttendee`. That happens right after the cancellation is saved, so when two are cancelled
  at the same moment, neither goes back to the other. It's only saved when it hasn't changed since it was read, so a
  booking at that moment still counts. An event type's `availabilityMethod`, `hideHostEmail` and `showAttendees` are in
  its `settings`.
- **When a host asks to move a call, their `answer`, `comment` and proposed time are in their own `eventAttendee` row**,
  as an attendee's are in theirs. When a manager asks, they're in the first host's.
- **`answeredAt` says which time an answer was about.** When an event moves, earlier answers are shown as
  `answeredBefore`.
- **`endedBy` is one word**: `attendee`, `user`, `app`, or the rule that ended it. `endedById` is their user id, when
  they have one. Names aren't saved here: an attendee's is on their booking, and anyone else's comes from the app's
  identity provider. So removing someone clears one id. `changedBy` and `userId` say the same in `eventLog`.
- **A move saves its `reason` too**, on the event and on the row of everyone it moved, in the write that sets their
  `startTime`. What a host wrote with an invitation is read from its entry in `eventLog`, by `bookingId`.
- **`createdBy` is who made an event type, an event or a series.** Outside an organization, something private is only
  for them and its hosts. It's cleared when that person is removed.
- **Someone without an account is found by their address on each date**, as someone with one is by their `userId`. It's
  copied from their booking, and changes with it. So their events and what to remove are one lookup each.
- **An `idempotencyKey` is compared with the booking's first entry in `eventLog`**, which has a fingerprint (SHA-256) of
  everything that was asked for. So the same key for something else is found without another column, also after the
  booking moved, and nobody's answers are kept twice. A booking that's refused is never saved, and neither is its key.
- **`eventLog` is for scheduling itself, and has no calls.** Its numbers stop double booking and overfull events. It
  also has what a booking first asked for, what a host wrote with an invitation, and what each person made. A page with
  a history is [the app's](spec.md#keeping-a-history).
- **An email address is saved in lowercase**, as in approvals, so `Sam@client.example` and `sam@client.example` are the
  same person.
- **Nobody's time zone is kept twice.** A host's is on their `schedule`, and everyone else's on their `booking`.
- **`booking` and `eventAttendee` are separate** because one booking can hold places on 16 dates. Each date has its own
  `status`, so one can be waiting while the others are confirmed. The booking is `confirmed` as soon as one date is, and
  [the API](api.md#what-comes-back) has the other statuses. Except in a series booked as a whole, its status and its
  `requestId` are worked out from its dates when it's read, so two dates that end at once can't leave it waiting for
  nothing.
- **`eventAttendee` has its event's `orgId`, `startTime` and `eventTypeId` too**, since an index can't cover two tables.
  Only `startTime` ever changes, and they're all kept when the event is cancelled. With an index by person, by
  organization and by booking, each with `startTime`, one person's events or a booking's next dates come soonest first
  without reading the old ones. Which series an event belongs to is only on the event.
- **A `booking` has no organization or event type of its own.** Its dates say both, or its series when it was booked as
  a whole, and those are read with it anyway. `seriesId` is only set for a series booked as a whole.
- **How many are coming is counted, not kept**, as in Cal.com, with one query for a whole page of events. So the number
  can't differ from the people in it.
- **A series booked as a whole counts its seats and its waitlist on the series**, from its bookings. Their own `status`
  says who's in the series, waiting, or has left, and `waitNumber` who's next. Those with a place are in every date,
  also ones added later, so each date keeps them busy and says whether they came.
- **`startTime` and `recurrence` are the rule a series follows now.** Moving a series to other days moves the days in
  its rule too, with the day its weeks start on, its `UNTIL` and every `originalStartTime` it reaches. `startTime` is
  then the first of those days, and a `COUNT` is what's left from there. The next dates are the rule's days after
  `plannedUntil`, so a date that was moved or cancelled on its own can't throw them off. That date keeps the time it was
  planned for in `originalStartTime`, which also says whether it's past a new end.
- **An event's `sequence` in the API is its `lastNumber`**, which every change to it takes the next one of.
- **A number on the waitlist is the next number of the event or series**, taken when someone joins, so two people never
  have the same one. It stays when they get the place, which says that it came from the waitlist. Someone waiting has no
  busy times and takes no seat. An offer takes a seat until `answerBy`.
- **When a waitlist closes isn't saved**, since it follows from the event's start and settings. So it's over at that
  moment for whoever looks, and a move or another `closeBefore` changes one row. The people on it are told, and their
  rows saved, when the timer runs.
- **`nextDueAt` is when an event's or a series' [timer](spec.md#its-own-timers) runs**, and empty when nothing is due. A
  timer carries the time it was set for, and does nothing when `nextDueAt` says another one. The one that runs sets the
  next time in the same write as what it sends. So each reminder goes out once, also when an event is moved and moved
  back.
- **What an event needs is copied into it.** Changing or archiving its event type never changes what's booked.
- **Search uses columns, not a search engine.** `title` and `description` are compared as text, and `metadata` and
  `additionalFields` by their own values, always within one organization and a stretch of time, which is indexed.
- **Cancelling an event leaves the rows of its people as they were**, without their busy times, so it can come back with
  the same people. In a series booked as a whole, it also leaves the bookings that have a place or an invitation, and
  they show as `cancelled` while the series is. Those still waiting for a place or an answer become `cancelled`.
- **A `cancelled` row is someone who gave up their place**, or was still waiting for a place or an answer. A row that
  only keeps an old number, such as a swapped-out host's, is `replaced`. It's never listed, counted or brought back, and
  no answer shows that status.
- Archiving an event type, or [deleting a schedule](#what-a-delete-does), leaves the bookings alone.
- **Every change to a row sets its `updatedAt`**, in the five tables an app may want to copy somewhere else. Someone who
  joins or answers changes their own row, not the event's. In the API, a booking's `updatedAt` is the latest of its own
  row and its dates', which are read with it anyway.
- Every other table has a `createdAt` too, which the diagram leaves out.

### What's in `settings`

[The settings](spec.md#settings) that have no column of their own:

| Table            | Has every setting it can take, except                                                                                                                                 |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `eventType`      | `title`, `scheduleId` and `metadata`, `hosts`, which are in `eventTypeHost`, `resourceIds`, which are in `eventTypeResource`, and `isArchived`, which is `archivedAt` |
| `eventSeries`    | `title`, `description`, `hosts`, which are in `eventSeriesHost`, `resourceIds`, which are in `eventSeriesResource`, `recurrence`, `bookedAsWhole` and `metadata`      |
| `scheduledEvent` | `title`, `description`, `metadata`, `hosts`, which are in `eventAttendee`, `resourceIds`, which are in `eventResource`, and `durationMinutes`, which its times say    |

An event that a booking made has a copy of its event type's settings, breaks included.

### Indexes

Besides the primary keys and the unique columns in the diagram:

| Table                 | Indexes                                                                                                                                                                                                                                     |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `schedule`            | `userId` and `orgId`                                                                                                                                                                                                                        |
| `eventType`           | `orgId, createdAt` and `scheduleId`                                                                                                                                                                                                         |
| `eventTypeHost`       | `eventTypeId, userId`, which is unique, `userId` and `scheduleId`                                                                                                                                                                           |
| `eventSeries`         | `orgId, lastStartTime` and `eventTypeId`                                                                                                                                                                                                    |
| `eventSeriesHost`     | `seriesId, userId`, which is unique, and `userId`                                                                                                                                                                                           |
| `scheduledEvent`      | `seriesId, position`, which is unique, `orgId, startTime`, `eventTypeId, startTime` and `seriesId, startTime`                                                                                                                               |
| `booking`             | `userId`, `email` and `seriesId, status, answerBy`                                                                                                                                                                                          |
| `eventAttendee`       | `eventId`, `userId, startTime`, `email, startTime`, `orgId, startTime, bookingId`, `orgId, status, startTime`, `bookingId, startTime`, `eventTypeId, startTime`, `eventTypeId, userId, createdAt` and `userId, busyNumber`, which is unique |
| `resource`            | `orgId` and `scheduleId`                                                                                                                                                                                                                    |
| `eventTypeResource`   | `eventTypeId, resourceId`, which is unique, and `resourceId`                                                                                                                                                                                |
| `eventSeriesResource` | `seriesId, resourceId`, which is unique, and `resourceId`                                                                                                                                                                                   |
| `eventResource`       | `eventId, resourceId`, which is unique, and `resourceId`                                                                                                                                                                                    |
| `eventLog`            | `eventTypeId`, `eventId`, `seriesId`, `bookingId` and `userId`, so removing someone finds what the log says about them                                                                                                                      |

- **Busy times are found by when they start**, as in Cal.com, so asking about one day doesn't read everything after it.
  An event lasts 14 days at most, and a break one, so the search starts that long before `from` and compares `busyFrom`
  and `busyTo`.
- **When a resource is busy is found through its events**, so nothing about them is kept twice. The database goes
  through what the organization has on around that time, and asks which of it is in that room. So a room that's been in
  use for years [takes no longer](#what-was-tested) than a new one. A copy of the `startTime` in `eventResource` would
  save a few milliseconds in an organization with very much on at once.
- **Requests that wait for an answer have their own**, by `status`, since a host opens that page every morning.
- **A person's bookings are shown by when they take place**, which their `eventAttendee` rows say. So the indexes of
  `booking` only find them.
- **`createdBy` has none.** Removing someone finds what they made through their entries in `eventLog`. There are few
  event types, so those are read whole.

### What's kept twice

What can be worked out from other rows isn't saved: how many are coming, the seats that are left, a booking's status,
how often someone came, and [who may see or do something](spec.md#what-someone-can-see). These are the only copies, and
each is there for a search or a check that would be slow or wrong without it:

| Kept                                                                                                                                                | Can be worked out from                                        | Kept since                                                                                        |
| --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `orgId`, `startTime` and `eventTypeId` of an `eventAttendee`                                                                                        | Its event                                                     | An index can't cover two tables, and this one finds someone's next events and a host's day        |
| `userId` and `email` of an `eventAttendee`                                                                                                          | Its booking, unless it's a host                               | One search finds everything that keeps a person busy                                              |
| What an `eventAttendee` says about a request or a place in a series booked as a whole: `status`, `requestId`, `answerBy`, `reason` and who ended it | Its booking, while the date is ahead                          | One search finds what keeps a person busy, and a date that's over keeps who was in it             |
| `busyFrom` and `busyTo`                                                                                                                             | Its event's times, and for a host its breaks                  | Overlaps are found by them                                                                        |
| `orgId` and `eventTypeId` of a `scheduledEvent` in a series                                                                                         | Its series                                                    | One index finds an organization's or an event type's events, in a series or not                   |
| `firstStartTime` and `lastStartTime` of a series                                                                                                    | Its dates                                                     | A list of series goes by the first, and leaves out the ones that are over                         |
| `lastTurnAt`                                                                                                                                        | The newest event the host has of that type                    | With 20,000 past calls, working it out took 48 ms on SQLite, for every visitor who opens the page |
| `nextDueAt`                                                                                                                                         | The start, the reminders and the other times something is due | A timer that was set before a move has to know that it's old                                      |

- **`logKey` and `defaultKey` aren't copies.** A `logKey` has the number a change took, which is nowhere else, and only
  a default schedule has a `defaultKey`.
- **Each is written in the same write as what it copies**, so the two never differ. Only a `lastTurnAt` that goes back
  is written just after it. A test compares them after hundreds of random changes.
- **One function works out when someone is busy**, from their status and their event, and one takes the `startTime` of
  everyone's rows along when an event moves. The types refuse a change that sets either by hand.
- **What someone has in a series booked as a whole is for their booking to say.** Their row on a date either says the
  same or is over, and one function writes both. When a date starts while they're still waiting, or a place is held for
  them, that date is over for them as soon as they get a place, leave or are told it's too late. So nothing from an old
  date can end what they have by then.
- **An event's own `title`, `description`, `timeZone` and `settings` aren't copies to keep up.** They're what was
  booked, and stay as they were when the event type changes. Neither are an event's own resources and hosts, which start
  as its series' and can change alone.

### What a delete does

Only `deleteSchedule`, `deleteResource`, and [removing someone or an organization](spec.md#removing-someone) delete
these rows. Everything else is archived or cancelled, and stays. Core deletes the rows that point to a deleted one
unless a table says otherwise, so each of them says:

| When this is deleted | This goes with it                                    | This stays, with an empty link  |
| -------------------- | ---------------------------------------------------- | ------------------------------- |
| `schedule`           | Nothing                                              | `eventTypeHost`                 |
| `eventType`          | `eventTypeHost`, `eventTypeResource`, `eventLog`     | `eventSeries`, `scheduledEvent` |
| `eventSeries`        | `eventSeriesHost`, `eventSeriesResource`, `eventLog` | `scheduledEvent`, `booking`     |
| `scheduledEvent`     | `eventAttendee`, `eventResource`, `eventLog`         | Nothing                         |
| `booking`            | `eventAttendee`, `eventLog`                          | Nothing                         |
| `resource`           | `eventSeriesResource`, `eventResource`               | Nothing                         |

- **A host whose schedule is deleted stays a host**, with the hours of their default schedule.
- **`deleteSchedule` refuses a location's schedule that a resource or an event type uses**, and `deleteResource` one
  that's in use. A hall would otherwise be open day and night, or a lesson be booked without one. The database refuses
  both too while an event type has it, so one that's given to an event type at that very moment stays. An event type
  that's archived loses its link in the same batch that deletes the resource. A series or an event that starts to use a
  resource takes [its number](#never-booked-twice), which stops a delete as well. When an organization goes, its event
  types and resources go before the schedules.
- Every column that points to another table has an index, so a delete doesn't read a whole table to find what to empty.
- The `eventTypeId` of an `eventAttendee` is a copy, not a link.

### What open times read

It's the call every visitor makes, so it asks the database the same few questions for 1 host as for 50:

| Reads                                                                                    | From                                     | By                         |
| ---------------------------------------------------------------------------------------- | ---------------------------------------- | -------------------------- |
| The event type                                                                           | `eventType`                              | `id`                       |
| Who can host it, and whose turn it is                                                    | `eventTypeHost`                          | `eventTypeId`              |
| All of those hosts' hours                                                                | `schedule`                               | `userId`                   |
| When they and the `attendeeIds` are busy, and how many each host has that day            | `eventAttendee`                          | `userId, startTime`        |
| Its other events, for seats and for how many of them a host has that day                 | `scheduledEvent`                         | `eventTypeId, startTime`   |
| The resources of the event type                                                          | `eventTypeResource`                      | `eventTypeId`              |
| Which schedule each of those follows                                                     | `resource`                               | `id`                       |
| When those and the event type's own location are open                                    | `schedule`                               | `id`                       |
| What the organization has on in that time that's in one of those resources               | `scheduledEvent` and its `eventResource` | `orgId, startTime`         |
| Which requests for those have run out                                                    | `eventAttendee`                          | `orgId, status, startTime` |
| How many places are taken in its events, who hosts them, and which requests have run out | `eventAttendee`                          | `eventTypeId, startTime`   |

- **An event type without resources, a location or a `capacity` skips the reads for those**, so an app that doesn't use
  rooms pays for one lookup.
- **Each is one query for everyone**, never one for each host, room or event type. The app's `getBusyTimes` and its
  identity provider are also asked once, with all the ids.
- **A test counts them**, with 1 host and with 50, and fails when the numbers differ. Another fails when one of them
  reads events from outside the time that's asked about, so it doesn't get slower as the years go by.
- Moving a booking reads that booking too, and asking when people are free only reads the third and the fourth, and the
  fourth again by address for someone who has booked without signing in. Asking when a resource is free only reads the
  resource, its schedule and what's on in it.

## Never booked twice

Two people can pick the same time at the same moment. D1 has no transactions to hold one of them back, so numbers do it:

- **Someone who's being booked takes their next number**, in `busyNumber`, and nobody has the same number twice. One
  number covers every date in that change, so a series of 52 dates doesn't take 52. This goes for every host whose time
  a change sets, whether they're picked, named, moved, swapped in, on a date that's added to a series, or on one that
  comes back, the people in `attendeeIds`, and a signed-in person who books or says yes. `book` looks at every host's
  day in one query, picks, reads the numbers of those it picked, and then their days again. If one is no longer free, it
  starts over. With up to four hosts it reads all their numbers first, and their days once.
- **A host who's [booked over a conflict](spec.md#booking-over-a-conflict) takes a number too.** Only the check is left
  out, so anyone who books an open slot at that moment still sees it.
- **Time that was only held, and is kept for longer, takes one too, in an event that goes on without them.** From its
  `answerBy` on, others count on that time being free, so they have to notice when it isn't. A host's yes to a request
  takes only the event's number: whoever counts on the time ends that event with it, which takes the same one.
- **Other people's times change in one write, without a number**: attendees when a host moves an event or brings one
  back, and whoever gets a place from the waitlist. That can overlap something else of theirs, as signing up can. So
  moving an event of 1,000 doesn't need 1,000 reads.
- **Each change to an event, or to who's in it, takes that event's next number**, in `logKey`. That covers joining,
  waiting, leaving, answering an invitation, confirming or declining a request (also when nobody answered in time),
  moving, asking to move, promoting someone, swapping a host, cancelling, coming back and a new capacity. A place that
  opens is passed down the waitlist in that same change.
- **An event type has its own number**, for every change to its settings or its hosts. So two managers who give it to
  different people at once don't both get their way.
- **A series has its own number**, for adding dates, for every change to the series, for a date of it that's cancelled
  or comes back, and for every change to the places, the waitlist or the settings of a series booked as a whole:
  joining, waiting, leaving, answering, confirming, declining, promoting someone, a new capacity, and an offer or
  request that runs out.
- **A resource has its own number**, for every change that gives it to a series or an event, or gives an event that has
  it another time: booking, making, moving, adding dates and bringing one back. One number covers all the dates in that
  change. An event type that starts to use it takes none, since that doesn't make it busy. Two people who book Hall A at
  the same moment both want its next number, and only one can have it. With `allowConflicts` it takes one too, and only
  the check is left out.
- **A booking has its own number**, for asking a host about it when it has several dates, and for the answer. So two of
  its dates that move at once are in one request.

Marking who came, and correcting a name, an address or `additionalFields`, take no number and aren't in the log. So two
hosts can mark people at the same time.

A change that does more than one of these takes each number. All of them are unique in the database. When two changes
take the same number, the second is refused, reads everything again, and usually finds the time or place gone. In a
group event there may still be places, and [a crowd](#many-people-at-once) that wants them takes turns.

Five details make it work:

- **The number is read first, and everything the decision depends on after it.** The other way round, a change that
  lands in between can be missed, and someone is booked twice. For a series booked as a whole, that's the series'
  number, so the series is read before its bookings, places and dates.
- **Every read goes to the main database.** Nothing may answer from a cache or a copy, so Hyperdrive's query caching has
  to be off, and it's on by default.
- **Numbers never go back down while someone has an account.** Rows stay when an event is cancelled or a host is swapped
  out. When `removeOrganization` deletes rows, or `removeUser` with an `orgId` empties them, each person's last number
  stays on a row with only their `userId` and `busyNumber`, and no event. So do the numbers taken in the last hour, or a
  booking that was held up could take one that came free. `moveUser` takes the new account's next number for the
  bookings it moves in one part. When someone is removed altogether, their numbers go too, since those are kept with
  their id.
- **What ran out is over at its `answerBy`.** Reading someone's day or a room's, or counting places, leaves it out. A
  change that needs that time or place ends it first, in the same change and with its message, when the timer hasn't
  yet. No call has to think of that: `makeChange` does it for the time of everyone who takes a number, and for every
  room. The hosts' rows of a request have its `answerBy` too, so reading their day doesn't take another query.
- **A number that was taken stays taken.** When someone's time changes, such as a call that moves or a second yes, their
  row keeps the number it has, and the next one goes on a row without an event. A row without times keeps its number
  too, as for a host who was swapped out. If a number came free again, a booking that was held up could take it, without
  having seen what was booked and moved in the meantime, and land on the same time. Rows that only keep a number go
  after an hour, once there's a later one.

### Many people at once

When sign-up opens, a hundred people can press the button in the same second. The database lets one of them through at a
time, and the others would try in vain and slow that one down. So a server lets them take turns:

- **Those who want the same thing wait in line**, and each looks at what's left when it's their turn. The first to come
  goes first. When an event turns out to be full, everyone behind hears that at once.
- **A server works out 20 changes at a time**, and the others start when there's room. With everyone reading at once,
  all of them would be slow, and nobody would be done in time.
- **After 10 seconds it's a `CONFLICT`** that says it's busy, not full, and pressing the button again is safe.
- **Nothing relies on it.** With several servers, each has a line of its own, and the numbers keep them apart. Whoever
  loses to another server tries again after a random wait, that gets longer each time. On Cloudflare Workers, people can
  be on many servers at once.

A round robin has a problem of its own, since everyone who books at the same moment wants whoever's turn it is. After
four looks at who's free, a booking takes one of the first two in line, then of the first four, and so on, and stays
with that host while they're free.

**PostgreSQL and MySQL can end one of two changes that wait for each other.** The
[Drizzle adapter](../../../adapters/database-drizzle/README.md) runs that one again, so nobody hears of it.

## What was tested

**All of it is built.** Its tests run on SQLite, Cloudflare D1, PostgreSQL and MySQL, as [testing](testing.md) says,
with real bookings. The reads and writes of different people are mixed up at random:

| Case                                                                                                                        | Result                                                                                                                                                                          |
| --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 40 people pick the same time                                                                                                | 1 gets it, 39 are told it was just taken                                                                                                                                        |
| Someone books the time another call is moving to                                                                            | One of the two goes through                                                                                                                                                     |
| One call is moved twice at once                                                                                             | It ends in one place, and the other move is refused                                                                                                                             |
| Someone takes the time a host proposed, while someone else books it                                                         | One of the two gets it                                                                                                                                                          |
| A host says no while whoever booked moves the call                                                                          | One of the two counts, and the call is never in two places                                                                                                                      |
| A host books over a conflict, while someone books the open slot                                                             | Both are saved, and nothing else is double booked                                                                                                                               |
| Two people book different event types with one place left in the day                                                        | One of the two gets it                                                                                                                                                          |
| 12 people pick the same time with a team of 3, and with 2 groups                                                            | 3 get it, and 2 do, each with hosts of their own                                                                                                                                |
| A host is put on an event twice at once, while someone books them                                                           | They're on it once, and an overlap is always in the answer                                                                                                                      |
| 60 people book a team of 5 at once, 5 for each of 12 times                                                                  | All 60 get in, and no host is in two places                                                                                                                                     |
| 150 random bookings, swaps, moves and cancellations in a team                                                               | No one is in two places by accident, and no turn is forgotten                                                                                                                   |
| Two hosts answer the same request differently at once                                                                       | One answer counts, and the other host hears that it was answered                                                                                                                |
| A host says yes while whoever booked moves or cancels the call                                                              | Nobody is held to a time the host hasn't agreed to                                                                                                                              |
| A yes at the last moment, a booking of the same time, and the timer                                                         | One of the first two gets it, and one answer is sent                                                                                                                            |
| 200 random requests, answers, moves and cancellations in a team                                                             | No one is in two places by accident, and nothing is left waiting                                                                                                                |
| 40 random teams, with time off, clock changes, daily limits and requests                                                    | The same open times as a simple count, minute by minute                                                                                                                         |
| 80 people sign up for 12 places                                                                                             | 12 get in, and 68 are told it's full                                                                                                                                            |
| 300 people sign up at once for 300 places                                                                                   | On SQLite all of them get in, within 2 seconds. On D1 it's 100 within 6 seconds, and of 300 about 170 to 240 in the 10 seconds that they wait. The others are told to try again |
| 30 people sign up for 12 places, each on a server of their own                                                              | 12 get in, and 18 are told it's full                                                                                                                                            |
| Two people without an account say yes to the last seat                                                                      | One of the two gets it                                                                                                                                                          |
| A host adds someone while others go for the last seat                                                                       | Nobody gets a seat that isn't there                                                                                                                                             |
| Someone leaves while two want their seat                                                                                    | One of the two gets it                                                                                                                                                          |
| People sign up while the event is cancelled, or its capacity drops                                                          | They're refused, or told it's cancelled with everyone else                                                                                                                      |
| Someone says yes and no at once, while the event comes back with another host                                               | They're in it once, or not at all                                                                                                                                               |
| Everyone is moved while someone signs up and someone leaves                                                                 | Everyone in it is at the new time                                                                                                                                               |
| A host makes an event, or brings one back, while someone books that time                                                    | The event is always saved. The booking is either in its `overlaps`, or refused                                                                                                  |
| Two people ask the same colleague along to two calls at that time                                                           | One of the two goes through                                                                                                                                                     |
| 40 people book one time of two hosts with 5 seats each                                                                      | 10 get in                                                                                                                                                                       |
| 40 random sets of group events, seats, invitations and answers                                                              | The same people, seats and times as a second calculation                                                                                                                        |
| Open times for 1 host and for 50                                                                                            | The same number of queries                                                                                                                                                      |
| The same booking sent five times at once, also with a team                                                                  | It's booked once, and all five get the same answer                                                                                                                              |
| An event is moved and moved back, or gets another reminder                                                                  | Each reminder is sent once                                                                                                                                                      |
| An event is moved while its reminder is being sent                                                                          | The reminder for the new time is sent too                                                                                                                                       |
| Three managers give an event type to someone else at once                                                                   | One of the three has it                                                                                                                                                         |
| Someone's address and name are corrected at once                                                                            | Both are saved, on the booking and on its place                                                                                                                                 |
| 8 people book one day, move and cancel, and some are held up                                                                | No host is ever in two places, alone or in a team                                                                                                                               |
| A day that begins or ends in the middle of an event of 14 days                                                              | It's open right until the event, and right after it                                                                                                                             |
| 200 random bookings, moves and cancellations                                                                                | No one is ever in two places, and every copy matches its source                                                                                                                 |
| A list where the app's rule lets few through                                                                                | Nothing is left out or shown twice                                                                                                                                              |
| A list where the app's rule lets 3 of 12,000 bookings through, and none                                                     | It has the 3, or nothing, within 0.2 seconds on SQLite and on D1                                                                                                                |
| 300 people book a team of 5 at once, each at a time of their own                                                            | On SQLite all of them get in, within 2 seconds. On D1 it's 100 within 9 seconds                                                                                                 |
| Every call on D1's free plan                                                                                                | 48 queries at most, also for 10 hosts and two requests that ran out. A list takes as many for 50 events as for 1                                                                |
| Someone or an organization is removed, a part at a time                                                                     | Each part stays under 50 queries                                                                                                                                                |
| A series is cancelled, moves or ends sooner while people sign up and leave                                                  | Everyone is in the dates that are left, at their new times, or free                                                                                                             |
| 100 people are invited to 365 dates, 2 at a time                                                                            | A group takes 0.1 seconds on SQLite and 0.6 on D1. When one is refused, those before it are in                                                                                  |
| A series is cancelled while its next dates are added                                                                        | None of its dates stay on                                                                                                                                                       |
| Two people change a series at once, and someone moves one date                                                              | One change follows the other, and that date stays where it was put                                                                                                              |
| A series gets another host while someone books that host for the same time                                                  | The series always gets them, and the booking is refused or was there first                                                                                                      |
| Two dates of one booking are given up while a host confirms it                                                              | Each date ends up confirmed or cancelled, never waiting                                                                                                                         |
| Two dates of one booking move while a host confirms it                                                                      | Both wait for the host again, in one request                                                                                                                                    |
| Someone signs up while their account is moved, or their organization is removed                                             | Nothing is left behind                                                                                                                                                          |
| 30 random series, moved, changed, ended, cancelled and booked at random                                                     | Every date, day and message is what a second calculation gives                                                                                                                  |
| A series of 52 dates and 45 people moves, or is cancelled, on D1's free plan                                                | Everyone hears of it once, over several runs, while others join and leave                                                                                                       |
| 11 people sign up at once for 5 places in a series booked as a whole, one of them three times                               | 5 get in, each on every date and once                                                                                                                                           |
| Someone leaves a full series booked as a whole while four want their place                                                  | One of the four gets it, or they're told it was full                                                                                                                            |
| A series booked as a whole moves, loses a date or gets more while people sign up and leave                                  | Whoever is in it is on every date that's left, at its new time, and nobody else is                                                                                              |
| A series that was over gets more dates, and people sign up again before they have those                                     | They keep the booking they have, and get the dates on it                                                                                                                        |
| It's cancelled while people sign up, leave and wait for a yes                                                               | Nobody is left waiting, and each hears of it once                                                                                                                               |
| A host says yes and no while whoever asked gives up                                                                         | They're out of the series and each of its dates, whichever comes first                                                                                                          |
| Someone who was invited and someone else go for its last place                                                              | One of the two gets it                                                                                                                                                          |
| 30 random series booked as a whole, with requests, invitations and answers                                                  | The people, seats and answers are what a second calculation gives                                                                                                               |
| Everything people and hosts do in such a series of 52 dates and 40 people, on D1's free plan                                | Under 50 queries for each                                                                                                                                                       |
| Someone signs up for a series booked as a whole while one of its dates gets longer                                          | They're busy until its new end                                                                                                                                                  |
| 80 people join and leave a waitlist at once, for 12 places                                                                  | The 12 are the first of those who stayed, and each hears of it once                                                                                                             |
| A host adds seats while people join and leave the waitlist                                                                  | Every seat is given away, and nobody waits while one is free                                                                                                                    |
| Many places are given away a few at a time while people leave and join                                                      | Nobody gets a place that isn't there, and they go to those who came first                                                                                                       |
| A host promotes two people while a seat opens and someone new comes                                                         | Both are in, also when that's one over the capacity, and the new one waits                                                                                                      |
| A held place has run out, and a late yes, two new people and the timer come at once                                         | The yes is refused, and the place is held for whoever was next                                                                                                                  |
| Someone says yes twice to a held place while it's taken back, or the event moves                                            | They have the place or not, and hear of it once at most                                                                                                                         |
| A host adds someone to a full event while a place goes to someone waiting                                                   | The first in line gets the place, or keeps their turn                                                                                                                           |
| 20 random events and series with a waitlist, also while the dates of a series go by                                         | Who's in, who waits, their turns and every message are what a second calculation gives                                                                                          |
| 40 people wait for a series of 52 dates, and it gets more places, on D1's free plan                                         | Under 50 queries for each call and each message, also while someone leaves and someone joins                                                                                    |
| Many people want one room at once, for event types, events and a series, or move there                                      | One of them gets it                                                                                                                                                             |
| They want it for different times                                                                                            | Each time goes to one of those who want it                                                                                                                                      |
| Two events trade rooms once one of them has moved                                                                           | Neither has both, and no room has two events                                                                                                                                    |
| A series with no end gets its next dates while someone books its room for one of them                                       | One of the two has the room. If it's not the series, that date is there without it, and the message says so                                                                     |
| A room is deleted while an event type, a series and an event start to use it                                                | It's deleted and they're refused, or it stays                                                                                                                                   |
| A host says yes to a request at the last moment, while they get something else then, in any of 12 ways                      | The yes is refused, or that's refused, or whoever did it is told that both are on                                                                                               |
| A request's time runs out while someone says yes to it and someone else wants its room                                      | One of the two has the room, and nobody is told it's taken when it isn't                                                                                                        |
| An event gets another host or room at each moment while someone books it or moves to it, by the host or room they asked for | They're never in an event with another one, and get their time with the one they asked for                                                                                      |
| 60 random teams, 40 random sets of group events and 30 random series, in rooms                                              | The same open times, dates and refusals as a second calculation                                                                                                                 |

**How long open times take**, on SQLite with 142,800 events and 1.6 million rows of people, on one computer. With half
as much history it takes just as long:

| Open times of            | A day | A month |
| ------------------------ | ----- | ------- |
| 1 host                   | 1 ms  | 1 ms    |
| 10 hosts who take turns  | 1 ms  | 4 ms    |
| 50 hosts who take turns  | 6 ms  | 19 ms   |
| 10 hosts who all attend  | 1 ms  | 5 ms    |
| 20 people, when all free | 1 ms  | 5 ms    |

**And with group events**, on 142,800 of them with 3 million rows of people:

| What                                                                          | Time           |
| ----------------------------------------------------------------------------- | -------------- |
| Open times of an event type with seats and 5 hosts, for a day and for a month | 2 ms and 5 ms  |
| The same with 50 hosts                                                        | 5 ms and 39 ms |
| The same with 10 colleagues who come along, for a month                       | 11 ms          |
| Ten of those event types at once, for a month                                 | 78 ms          |
| A week of the calendar, 50 on a page                                          | 12 ms          |
| Who's in an event of 1,000, 50 on a page, with the counts                     | 7 ms           |
| Signing up, for an empty event and for one of 990 people                      | 2 ms and 4 ms  |
| Moving an event of 1,000 people                                               | 27 ms          |

**And with series**, on 2,500 of them with 130,000 dates and 1.4 million rows of people, in five years:

| What                                                                | Time            |
| ------------------------------------------------------------------- | --------------- |
| Open times of 50 hosts who all teach classes, for a month           | 41 ms           |
| The list of series, 50 on a page                                    | 17 ms           |
| All 52 dates of one series                                          | 12 ms           |
| A week of the timetable, 50 on a page                               | 18 ms           |
| Someone's own bookings, and those of a host with 5,200 people ahead | 13 ms and 73 ms |
| Making a series of 52 dates                                         | 30 ms           |
| Signing up for 52 dates, one by one and as a whole                  | 22 ms and 18 ms |
| Letting someone into a series that's booked as a whole              | 35 ms           |
| Inviting 12 people to 52 dates, and adding them                     | 80 ms and 86 ms |
| Moving 52 dates with 10 people in each, and cancelling them         | 66 ms and 34 ms |

**A series as large as the default limits allow**, with 365 dates and 990 people in each, is booked as a whole here. It
has 361,000 rows:

| What                                       | Time                                   |
| ------------------------------------------ | -------------------------------------- |
| The series, and 100 of its dates           | 6 ms and 17 ms                         |
| Who's in it, 100 on a page with the counts | 25 ms                                  |
| Its bookings, 50 on a page                 | 370 ms                                 |
| Signing up for it, and leaving it          | 100 ms and 67 ms                       |
| Cancelling one date, and moving one        | 76 ms and 103 ms                       |
| Moving all of it                           | a minute, most of it in the background |
| 100 more places, for people who waited     | 25 seconds, in the background          |

**And with waitlists**, on 2,500 full series in five years, with 130,000 dates and 4 million rows of people. Each has 20
seats and 10 people waiting:

| What                                          | As a whole | By the date |
| --------------------------------------------- | ---------- | ----------- |
| Joining the waitlist of all 52 dates          | 12 ms      | 17 ms       |
| Someone leaves, and the first in line gets in | 20 ms      | 27 ms       |
| Giving someone a place                        | 11 ms      | 14 ms       |
| Five more seats, with everyone told           | 81 ms      | 113 ms      |
| Ending the waitlist, with everyone told       | 69 ms      | 66 ms       |

For one date, joining the waitlist takes 4 ms and giving someone a place takes 2 ms. Open times of 50 hosts who all
teach these classes take 32 ms for a month, and a week of the timetable takes 13 ms.

A series with 500 seats and 950 people waiting takes longer, since the first in line is found among all who wait:

| What                                                  | As a whole | By the date | One date |
| ----------------------------------------------------- | ---------- | ----------- | -------- |
| Joining the waitlist                                  | 13 ms      | 29 ms       | 4 ms     |
| Someone leaves, and the first in line gets in         | 18 ms      | 172 ms      | 6 ms     |
| 400 more seats, with everyone told, in the background | 4 s        | 13 s        | 0.2 s    |

That's with the database's statistics, which PostgreSQL and MySQL gather by themselves. SQLite and D1 only have them
once `PRAGMA optimize` has run. Without them most calls take as long, and signing up for 52 dates one by one takes 130
ms.

**And with rooms**, on 142,800 events in 1,000 days, each in one of 20 rooms. The busiest has had 8,568 of them:

| Open times of                        | Without a room | In the busiest one | In ten at once |
| ------------------------------------ | -------------- | ------------------ | -------------- |
| 1 host, for a day                    | 1 ms           | 2 ms               | 2 ms           |
| 1 host, for a month                  | 1 ms           | 4 ms               | 5 ms           |
| 10 hosts who take turns, for a day   | 2 ms           | 2 ms               | 2 ms           |
| 10 hosts who take turns, for a month | 6 ms           | 8 ms               | 9 ms           |
| 50 hosts who take turns, for a day   | 5 ms           | 5 ms               | 5 ms           |
| 50 hosts who take turns, for a month | 19 ms          | 25 ms              | 26 ms          |
| 10 hosts who all attend, for a month | 6 ms           | 10 ms              | 13 ms          |

| What                                                        | Time             |
| ----------------------------------------------------------- | ---------------- |
| When the busiest room is free, for a day and for a month    | 1 ms and 3 ms    |
| When ten busy rooms are all free, for a day and for a month | 1 ms and 13 ms   |
| A week of what's on in the busiest room, and in ten of them | 7 ms and 11 ms   |
| Making a series of 52 dates, without a room and with two    | 12 ms and 30 ms  |
| Moving it                                                   | 21 ms and 36 ms  |
| Making a series of 365 dates, without a room and with two   | 37 ms and 69 ms  |
| Moving it                                                   | 61 ms and 117 ms |

With five years of these events, 260,600 of them, it all takes just as long.

### On each kind of database

The numbers above are from SQLite on one computer. These are from the others, each on one of GitHub's machines for CI,
with five years of a large organization: 2,500 series of 52 dates, the calls of 50 hosts, 20 rooms, and one series of
365 dates with 500 people. That's 238,500 events and 1.8 million rows of people. The databases run next to the app, so a
real one adds the way there and back for each query. D1 was the local one, which takes about 1 ms more for each. The
machines aren't all as fast: the same run can take half as long again on another, as D1's did here.

| Open times of                             | D1    | PostgreSQL | MySQL |
| ----------------------------------------- | ----- | ---------- | ----- |
| 1 host, for a day                         | 11 ms | 2 ms       | 2 ms  |
| 1 host, for a month                       | 13 ms | 3 ms       | 5 ms  |
| 10 hosts who take turns, for a month      | 28 ms | 10 ms      | 12 ms |
| The same in one busy room                 | 44 ms | 12 ms      | 28 ms |
| 50 hosts who take turns, for a day        | 29 ms | 10 ms      | 17 ms |
| 50 hosts who take turns, for a month      | 92 ms | 42 ms      | 50 ms |
| 20 people, when all are free, for a month | 37 ms | 15 ms      | 19 ms |
| Ten busy rooms, when free, for a month    | 42 ms | 27 ms      | 50 ms |

| What                                                 | D1     | PostgreSQL | MySQL  |
| ---------------------------------------------------- | ------ | ---------- | ------ |
| A week of everyone's calendar, 50 on a page          | 38 ms  | 33 ms      | 18 ms  |
| A week of one host's                                 | 27 ms  | 9 ms       | 8 ms   |
| All 52 dates of a series                             | 22 ms  | 6 ms       | 6 ms   |
| Someone's own bookings                               | 30 ms  | 13 ms      | 9 ms   |
| The bookings of a host with 100 people a week        | 90 ms  | 41 ms      | 71 ms  |
| Everyone's bookings, for an admin                    | 46 ms  | 38 ms      | 115 ms |
| Those that wait for a yes, when there are none       | 18 ms  | 21 ms      | 15 ms  |
| Those that were cancelled                            | 111 ms | 91 ms      | 104 ms |
| Those of someone by name, in everything that's ahead | 168 ms | 51 ms      | 75 ms  |
| Booking one of 50 hosts                              | 75 ms  | 23 ms      | 37 ms  |
| Moving it                                            | 43 ms  | 11 ms      | 13 ms  |
| Cancelling it                                        | 30 ms  | 8 ms       | 8 ms   |
| Signing up for 52 dates, as a whole                  | 54 ms  | 20 ms      | 22 ms  |
| Making a series of 52 dates in a room                | 168 ms | 33 ms      | 34 ms  |
| Moving 52 dates with 10 people in each               | 252 ms | 218 ms     | 181 ms |
| Cancelling them                                      | 76 ms  | 49 ms      | 43 ms  |
| Removing someone who has been in classes for years   | 244 ms | 86 ms      | 91 ms  |
| Removing a host of 2,600 dates, in 60 parts          | 1.1 s  | 388 ms     | 1.0 s  |
| The bookings of the series of 365 dates              | 362 ms | 163 ms     | 591 ms |
| The cancelled ones in it, among 182,000 places       | 104 ms | 153 ms     | 100 ms |

- **A name is looked for among everyone who's coming in that time**, since a text in the middle of a name has no index.
  The index on `orgId, startTime, bookingId` gives those bookings without reading a row of theirs. With a `to`, or for
  one host or series, there are far fewer.
- **PostgreSQL's numbers are with `jit` off.** With it on, the cancelled bookings of a busy host take 380 ms and not 140
  ms: it compiles the query first, which takes longer than running it.
- **MySQL gets hints**, which name the index that finds the rows. Without them it starts with a whole table for some of
  these lists, and takes seconds. `better-apps generate` writes the indexes into your Drizzle tables, where the adapter
  reads their names.
- **Every index is used** by a query that the tests run, so none of them only slows down writes.

`rrule-temporal` was tried with every rule the spec shows, over a clock change, and gave the right days. It accepts some
rules the standard forbids, such as one with `COUNT` and `UNTIL`, so the feature refuses those itself.
