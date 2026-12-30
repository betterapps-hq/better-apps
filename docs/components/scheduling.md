# Scheduling components

Part of the [components spec](spec.md). **This is a design. Nothing of it is built.** [How they're built](building.md)
has what they share. They come from `@better-apps/scheduling/components` unless a part says otherwise, on top of
[scheduling's hooks](../../packages/features/scheduling/docs/hooks.md).

**[Nylas](https://developer.nylas.com/docs/v3/scheduler/) is the measure**, since it's also a service to build with. Its
components cover booking a time and setting up an event type. No calendar, agenda or series builder was found in its
documentation.

| Part                                      | For                                               |
| ----------------------------------------- | ------------------------------------------------- |
| [Booking a time](#booking-a-time)         | Whoever books                                     |
| [Classes and series](#classes-and-series) | Whoever signs up                                  |
| [Availability](#availability)             | Hosts, and whoever manages them                   |
| [Event types](#event-types)               | Whoever sets up what can be booked                |
| [Events and series](#events-and-series)   | Whoever puts a class or a meeting on the calendar |
| [The calendar](#calendar)                 | Everyone                                          |
| [Running it](#running-it)                 | Hosts and the front desk                          |

## Booking a time

| Component             | Shows                                                       | Hook                            | At Nylas                                                                                  |
| --------------------- | ----------------------------------------------------------- | ------------------------------- | ----------------------------------------------------------------------------------------- |
| `Scheduler`           | The whole page, from picking a day to the confirmation      | All of the ones below           | [Scheduling](https://developer.nylas.com/docs/reference/ui/scheduling/)                   |
| `EventTypeList`       | What someone can book                                       | `useEventTypes`                 |                                                                                           |
| `DatePicker`          | A month, with the days that have open times                 | `useAvailability`, its `days`   | [Date picker](https://developer.nylas.com/docs/reference/ui/date-picker/)                 |
| `TimeSlots`           | The open times on a day                                     | `useAvailability`, its `slots`  | [Timeslot picker](https://developer.nylas.com/docs/reference/ui/timeslot-picker/)         |
| `TimeZonePicker`      | The time zone times are shown in                            | None                            |                                                                                           |
| `SelectedSlot`        | What's about to be booked                                   | None                            | [Selected event card](https://developer.nylas.com/docs/reference/ui/selected-event-card/) |
| `BookingForm`         | Name, email and the app's own questions                     | `book`                          | [Booking form](https://developer.nylas.com/docs/reference/ui/booking-form/)               |
| `BookingConfirmation` | It's booked, it waits for a yes, or they're on the waitlist | `useBooking`                    | [Booked event card](https://developer.nylas.com/docs/reference/ui/booked-event-card/)     |
| `RescheduleBooking`   | Picks another time                                          | `useBooking`, `useAvailability` |                                                                                           |
| `CancelBooking`       | Cancels, with a reason                                      | `useBooking`                    | [Cancel booking form](https://developer.nylas.com/docs/reference/ui/cancel-booking-form/) |
| `BookingList`         | Everything someone booked                                   | `useBookings` with `mine`       |                                                                                           |

The whole page:

```tsx
<Scheduler eventTypeId={introCall} onBooked={(booking) => navigate(`/booked/${booking.id}`)} />
```

The same parts, placed by the app. `SchedulerRoot` loads the times and keeps what's picked:

```tsx
<SchedulerRoot eventTypeId={introCall}>
  <aside>
    <SelectedSlot />
    <TimeZonePicker />
  </aside>
  <DatePicker />
  <TimeSlots hourFormat="24" />
  <BookingForm>
    <TopicQuestion name="topic" />
  </BookingForm>
</SchedulerRoot>
```

- **The first month shown is the first one with an open time.** With none, it says so and offers what the app wants,
  such as a way to write.
- **Days and slots are lists to move through with arrow keys.** Page Up and Page Down go by the month. A day says how
  many times it has.
- **On a phone it's one thing at a time:** the day, the time, then the form, with a way back that keeps everything.
- **What's on screen stays while the next month loads.**
- **When someone else just booked that time**, the form says so, keeps every answer, and shows the times that are left.
- **The time zone is the browser's until someone picks another**, and is named above the slots.
- With several event types in one, such as the same lesson at two locations, each slot says which.
- An appointment that repeats asks how many times, and shows the dates that aren't free.
- **Hosts and managers get more:** booking for someone else, and booking over a conflict after they're told what's in
  the way.

### Questions

**The app writes its questions as fields inside `BookingForm`.** Each has the `name` that `additionalFields` has, and an
answer the server refuses comes back at its field. Any field works, also from another library.

**A questions editor**, where whoever manages an event type adds and changes them, needs
[questions that are kept as data](spec.md#what-features-need-first). `QuestionsEditor` and `BookingQuestions` come with
that.

### What a confirmation says

| `status`     | It says                                                                        |
| ------------ | ------------------------------------------------------------------------------ |
| `confirmed`  | "You're booked", with when, where and who hosts, and ways to move or cancel it |
| `pending`    | "Waiting for Kim to confirm", and until when                                   |
| `waitlisted` | "You're number 3 on the waitlist"                                              |

With a `key`, someone without an account sees and changes their own booking.

## Classes and series

| Component          | Shows                                                           | Hook                         |
| ------------------ | --------------------------------------------------------------- | ---------------------------- |
| `EventList`        | What's coming up, by day, with how many places are left         | `useEvents`, `useSeriesList` |
| `EventCard`        | One date or one series, with its button                         | `useEvent`, `useSeries`      |
| `EventSignUp`      | Signs up for one date                                           | `useEvent`                   |
| `SeriesSignUp`     | Signs up for every date that's left, or the series as a whole   | `useSeries`                  |
| `WaitlistStatus`   | Where someone is on the waitlist, and a place to accept in time | `useBooking`                 |
| `InvitationAnswer` | Yes, no, maybe or another time, with a comment                  | `useBooking`                 |

- **When a button isn't there, its reason is**, from `cannotBookReason`: "Sign-up opens on 3 May", "Full", or "You're in
  this one".
- **Signing up for a series shows its dates first**, with the ones that are full. Someone can take the rest.
- **A place from the waitlist has a clock**: "Yours until 14:20". When it's over, the card says so.
- For a series, `InvitationAnswer` answers for all dates, or for one.

## Availability

| Component            | Does                                                                  | Hook                             | At Nylas                                                                                                              |
| -------------------- | --------------------------------------------------------------------- | -------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `AvailabilityEditor` | The whole screen: which schedule, its hours, its changes and time off | `useSchedules`                   | [Availability picker](https://developer.nylas.com/docs/reference/ui/availability-picker/)                             |
| `SchedulePicker`     | Picks, names and adds schedules, and says which is the default        | `useSchedules`                   |                                                                                                                       |
| `WeeklyHours`        | Hours for each day, with breaks                                       | `useSchedule`                    | [Time window picker](https://developer.nylas.com/docs/reference/ui/time-window-picker/)                               |
| `DateOverrides`      | Other hours, or none, on certain dates                                | `useSchedule`                    | [Specific time availability picker](https://developer.nylas.com/docs/reference/ui/specific-time-availability-picker/) |
| `TimeOff`            | A stretch of days away, with a note                                   | `useSchedule`                    |                                                                                                                       |
| `FindTime`           | When several people, and a room, are all free                         | `useAvailability` with `userIds` |                                                                                                                       |

- **Each day is a switch and its ranges**, up to four. "Copy to other days" asks which.
- **What's wrong is said at the range**, before it's saved: one that ends before it starts, or two that overlap.
- **What's already booked in time off is shown before it's saved**, since taking time off doesn't cancel anything.
- Time off in the default schedule closes the others too, and the screen says so.
- The time zone is part of a schedule, and named at the top.
- `FindTime` can only ask about people in the organization, and never says why someone isn't free.
- **`WeeklyHours` works for a location's hours** as well, and in an event type for hours of its own.

## Event types

| Component            | Sets                                                     | Settings                                                                                           | At Nylas                                                                                                                                                                                                                                                |
| -------------------- | -------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `EventTypeEditor`    | All of it, in sections                                   |                                                                                                    | [Scheduler editor](https://developer.nylas.com/docs/reference/ui/scheduler-editor/)                                                                                                                                                                     |
| `EventTypeManager`   | The list, with pause, archive and copy                   | `isPaused`, `isArchived`                                                                           | [List configurations](https://developer.nylas.com/docs/reference/ui/list-configurations/)                                                                                                                                                               |
| `EventDetailsFields` | What it's called and where it is                         | `title`, `description`, `location`, `isLocationPublic`                                             | [Event info](https://developer.nylas.com/docs/reference/ui/event-info/)                                                                                                                                                                                 |
| `DurationField`      | How long it is, and how often one can start              | `durationMinutes`, `intervalMinutes`                                                               | [Event duration](https://developer.nylas.com/docs/reference/ui/event-duration/)                                                                                                                                                                         |
| `HostPicker`         | Who hosts, with which hours, and how they share bookings | `hosts`, `availabilityMethod`, `hideHostEmail`                                                     | [Scheduling method](https://developer.nylas.com/docs/reference/ui/scheduling-method/)                                                                                                                                                                   |
| `BookingLimits`      | Notice, breaks, how far ahead and how many a day         | `minimumBookingNotice`, `bufferBefore`, `bufferAfter`, `availableDaysInFuture`, `maxPerDay`        | [Buffer time](https://developer.nylas.com/docs/reference/ui/buffer-time/), [booking notice](https://developer.nylas.com/docs/reference/ui/min-booking-notice/), [future bookings](https://developer.nylas.com/docs/reference/ui/limit-future-bookings/) |
| `ChangeRules`        | Whether people can move or cancel, and until when        | `disableRescheduling`, `minimumRescheduleNotice`, `disableCancelling`, `minimumCancellationNotice` | [Cancellation notice](https://developer.nylas.com/docs/reference/ui/min-cancellation-notice/)                                                                                                                                                           |
| `ConfirmationRules`  | Whether a host has to say yes, and how long they have    | `requiresConfirmation`, `confirmWithin`                                                            | [Booking confirmation type](https://developer.nylas.com/docs/reference/ui/booking-confirmation-type/)                                                                                                                                                   |
| `ReminderFields`     | When to remind, and whom                                 | `reminders`                                                                                        | [Reminder emails](https://developer.nylas.com/docs/reference/ui/reminder-emails/)                                                                                                                                                                       |
| `CapacityFields`     | How many people it takes, and the waitlist of an event   | `capacity`, `showAttendees`, `waitlist`                                                            | [Event capacity](https://developer.nylas.com/docs/reference/ui/event-capacity/)                                                                                                                                                                         |
| `ResourcePicker`     | The rooms or equipment it uses                           | `resourceIds`                                                                                      |                                                                                                                                                                                                                                                         |
| `EventAccess`        | Who can see and book it, and from when                   | `isPublic`, `opensAt`, `closesAt`                                                                  |                                                                                                                                                                                                                                                         |

- **The editor shows what someone will see**, beside the form or behind a tab on a phone. It's the real `Scheduler`, and
  nothing can be booked in it. Its times are the ones from before the change until that's saved.
- **It opens with four things to fill in:** the title, how long, who hosts and where. Everything else has a default and
  is folded up, with its value in the heading: "Limits: 1 hour's notice, up to 60 days ahead".
- **Lengths are said the way people do**, such as "2 days before". What's saved is in minutes.
- "How they share bookings" is in words: "Everyone has to be free", "Whoever is free", or "Whoever has had the fewest".
- It says that what's already booked stays as it was.
- **The app passes its rooms**, with their names and pictures, since scheduling only has their ids:
  `resources={[{ id, name, image, detail: "Fits 12" }]}`. A room that's taken or closed says so for the time that's
  picked.
- A section takes the app's own fields for `metadata`, as its children.

## Events and series

From `@better-apps/scheduling/components/series-builder`, since working out a repeat adds 63 KB to a page.

| Component      | Does                                                                 | Hook                      |
| -------------- | -------------------------------------------------------------------- | ------------------------- |
| `EventBuilder` | Puts an event on the calendar: once, or as a series                  | `useEvents`, its `create` |
| `RepeatEditor` | How it repeats, and when it ends                                     | None                      |
| `SeriesDates`  | Every date before it's saved, with ones to leave out and other rooms | `previewDates`            |
| `SeriesEditor` | Changes a series, and shows which dates that reaches                 | `useSeries`               |
| `ScopePicker`  | "This date", "This and the ones after" or "All of them"              | None                      |

### The repeat editor

- **It starts with what's likely for the day that's picked:** "Every week on Tuesday", "Every 2 weeks on Tuesday",
  "Every month on the second Tuesday", "Every weekday".
- "Something else" opens the parts: every how many, which days, and an end, which is never, on a date, or after a number
  of times.
- **Below it's always one sentence**: "Every Tuesday and Thursday, 16 times, until 4 March 2027".
- It reads and writes `recurrence`, a rule in the calendar standard. **A rule it can't show is kept as it is** and said
  in words as far as it can be, instead of being changed.
- "End after 10 times" counts dates that are left out, as the standard does, so the sentence says how many are held.

### Series dates

- **The dates are a list and a small month.** Leaving one out is a press. The first can't be left out.
- Holidays from the app's own list are left out with one press, and named: `holidays={[{ date, name }]}`.
- **A room that's taken or closed stops the save**, and each date it's about says so. Then that date gets another room,
  is left out, or is booked anyway.
- **A host who's busy doesn't stop it.** It's saved, and the builder then says which dates are at the same time as
  something else.
- **A date that follows no rule is moved after it's saved**, since a series starts from a rule. The builder saves first
  and then opens that date.
- The first 10 are there at once, and "Show more" has the rest.

### Changing one

- **`ScopePicker` asks before anything is saved**, and says how many people it reaches.
- Other days of the week are a new series. The editor says so and offers it, with everyone in it, through
  `addAttendees`.
- A date that someone moved on its own is marked, with where it was.

## Calendar

From `@better-apps/scheduling/components/calendar`.

| Component                                      | Shows                                                       | Hook                        |
| ---------------------------------------------- | ----------------------------------------------------------- | --------------------------- |
| `Calendar`                                     | All of the views, with a way to switch, and to go to a date | `useEvents`                 |
| `CalendarMonth`, `CalendarWeek`, `CalendarDay` | That view alone                                             | `useEvents`                 |
| `CalendarAgenda`                               | A list by day. It's what a phone starts with                | `useEvents`                 |
| `ResourceTimeline`                             | A row for each room or host, with the hours across          | `useEvents`, `useBusyTimes` |
| `MiniCalendar`                                 | A small month, to go to a date                              | None                        |
| `EventPopover`                                 | One event: what, when, where, who, and what can be done     | `useEvent`                  |

```tsx
<Calendar
  view="week"
  filter={{ hostId: me }}
  resources={rooms}
  onCreate={(draft) => setDraft(draft)}
  renderEvent={(event) => <LessonLabel event={event} />}
/>
```

### Laying it out

- **Everything is in one time zone**, which is named above the hours, and can be another person's. A second one can be
  shown beside it.
- **Events at the same time are side by side**, and never cover each other. When there's no room left for them, a day
  has "+3 more", which opens the day.
- **A night the clocks change has 24 rows like any other.** What's in the hour that comes twice is at that hour, and as
  tall as it is long.
- Something that goes over midnight is on both days. Something that takes days is in a row at the top.
- A short one is always tall enough to press.
- **Hours that are closed are shaded**, from the schedules or the rooms on it. The first hour on screen is the first one
  with something on.
- **A line says what time it is**, and moves by itself.
- Colors are by event type, host, room or status, with `colorBy`. The same thing is always said in words too.
- **Everything in the time on screen is there before it's drawn**, so a busy Friday never looks empty.

### Changing things on it

| Do                              | With a mouse         | On a touch screen    | With a keyboard                                       |
| ------------------------------- | -------------------- | -------------------- | ----------------------------------------------------- |
| Make one                        | Drag over empty time | Hold, then drag      | Enter on an empty hour                                |
| Move it                         | Drag it              | Hold, then drag      | "Move" in its pop-up, then arrow keys, or type a time |
| Make it longer                  | Drag its lower edge  | "Edit" in its pop-up | "Edit" in its pop-up                                  |
| Move it to another room or host | Drag it to that row  | "Edit" in its pop-up | "Edit" in its pop-up                                  |

- **Only what the viewer may change can be dragged**, from each event's own `viewer`.
- It moves in steps of 15 minutes, or what `step` says. While it moves, it shows the new time.
- **A series asks which dates**, once it's let go. Escape puts it back.
- It's in its new place at once. When that's refused, it goes back, with why.
- **A room that's taken or closed stops it too**, and a host can put it there anyway. When only a host is busy it's
  saved, and a notice says what it's on top of.
- People in it hear of a move, so when there are any it says how many, and asks.

### A screen reader

- A view is a list of days, each with its events in order. **It isn't a grid of empty hours to walk through.**
- Each event says its title, its time, its state and its place, in one go.
- Moving one reads out the new time with each step.

## Running it

| Component         | Does                                                    | Hook                          | At Nylas                                                                                                             |
| ----------------- | ------------------------------------------------------- | ----------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `BookingRequests` | Say yes, no, or suggest another time                    | `useBookings` with `pending`  | [Organizer confirmation card](https://developer.nylas.com/docs/reference/ui/organizer-confirmation-card/), yes or no |
| `BookingsTable`   | Finds bookings by name, date, host and state            | `useBookings`                 |                                                                                                                      |
| `BookingDetails`  | One booking, with everything on it and what can be done | `useBooking`                  |                                                                                                                      |
| `AttendeeList`    | Who's coming, what they answered, and what they said    | `useAttendees`                |                                                                                                                      |
| `CheckIn`         | Marks who came, one by one or everyone                  | `useAttendees`, its `mark`    |                                                                                                                      |
| `WaitlistManager` | The waitlist in order, and gives someone a place        | `useAttendees`, its `promote` |                                                                                                                      |
| `InvitePeople`    | Adds people, by name or by pasting addresses            | `useEvent`, `useSeries`       |                                                                                                                      |

- **A request that changed while it was open isn't confirmed by mistake.** It's shown again as it is.
- **`InvitePeople` takes a list pasted from anywhere**, shows what it made of it, and says who was already in.
- `CheckIn` is made for a phone at the door: big rows, a search, and how many are here so far. A mark can be taken back.
- `BookingDetails` takes comments and files with [add-ons](building.md#add-ons) for `scheduling.booking`. Whoever booked
  can see comments too, unless the app gives them a visibility of their own for hosts.

## Left out

- **For later:** calendars from Google and Outlook on ours, printing, and a year view.
- **"Why isn't this free?"** needs [work in scheduling](spec.md#what-features-need-first) first.
- **The app's own:** payments, emails, `.ics` files, and what rooms are.
