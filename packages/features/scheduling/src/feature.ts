import { defineFeature, setupFeature, type EventHandlers, type StandardSchemaV1 } from "better-apps"
import { addSeriesAttendees } from "./addAttendees.js"
import { answerRequest } from "./answerRequest.js"
import { answerBookingEvent, answerInvitation } from "./answers.js"
import { listAttendees, listSeriesAttendees, markAttendance } from "./attendees.js"
import { book } from "./book.js"
import { listBusyTimes } from "./busyTimes.js"
import type { SchedulingCalls } from "./calls.js"
import { cancelSeries } from "./cancelSeries.js"
import { cancelBooking, cancelBookingEvent, updateBooking } from "./changeBooking.js"
import { cancelEvent, getEvent, updateEvent } from "./changeEvent.js"
import { resolveConfig, type Config } from "./config.js"
import { createEvent } from "./createEvent.js"
import type { MaybeSchema } from "./data.js"
import { continueWaitlist, expireOffer, expireRequest, runTimer } from "./due.js"
import { engineFor, type Context } from "./engine.js"
import { schedulingEvents, sentEvents, type SchedulingEventData, type SentEvents } from "./events.js"
import { createEventType, getEventType, listEventTypes, updateEventType } from "./eventTypes.js"
import { getAvailability } from "./getAvailability.js"
import { getBooking, getBookingKeys } from "./getBooking.js"
import { schedulingHttp } from "./http.js"
import { invite, inviteToSeries } from "./invite.js"
import { listBookings, listEvents, listSeries } from "./lists.js"
import { moveUser } from "./moveUser.js"
import type { SchedulingOptions } from "./options.js"
import { promoteBooking, promoteBookingEvent } from "./promote.js"
import { removeOrganization } from "./removeOrganization.js"
import { continueRemoval, removePerson, removeUser } from "./removePeople.js"
import { requestReschedule, rescheduleBooking } from "./reschedule.js"
import { createResource, deleteResource, updateResource } from "./resources.js"
import { createSchedule, deleteSchedule, getSchedule, listSchedules, updateSchedule } from "./schedules.js"
import { schedulingSchema } from "./schema.js"
import { runSeriesTimer } from "./series.js"
import { getSeries } from "./seriesAccess.js"
import { continueChange } from "./seriesPeople.js"
import { schedulingSubjects } from "./subjects.js"
import { updateSeries } from "./updateSeries.js"

const { defineAction } = setupFeature({ events: sentEvents })

function createFeature<TypeData extends MaybeSchema, Data extends MaybeSchema, Fields extends MaybeSchema>(
  options: SchedulingOptions<TypeData, Data, Fields>
) {
  type Calls = SchedulingCalls<TypeData, Data, Fields>
  // What the calls work with isn't typed by the app, and what it gives them is checked by its own schemas.
  const config = resolveConfig(options as unknown as SchedulingOptions)

  type Run<Name extends keyof Calls, Parsed> = (
    config: Config,
    context: Context,
    input: Parsed
  ) => Promise<SchedulingCalls[Name]["output"]>

  /** Declares a call whose callers pass what the app's schemas take, and get back what those make of it. */
  const action = <Name extends keyof Calls, Parsed>(
    _name: Name,
    schema: StandardSchemaV1<unknown, Parsed>,
    run: Run<Name, Parsed>
  ) =>
    defineAction<StandardSchemaV1<Calls[Name]["input"], Parsed>, Calls[Name]["output"]>({
      input: schema as StandardSchemaV1<Calls[Name]["input"], Parsed>,
      handler: async (context) => (await run(config, context, context.input)) as Calls[Name]["output"]
    })
  /** Declares a call that only the app's own server can make. */
  const serverAction = <Name extends keyof Calls, Parsed>(
    _name: Name,
    schema: StandardSchemaV1<unknown, Parsed>,
    run: Run<Name, Parsed>
  ) =>
    defineAction<StandardSchemaV1<Calls[Name]["input"], Parsed>, Calls[Name]["output"], true>({
      input: schema as StandardSchemaV1<Calls[Name]["input"], Parsed>,
      serverOnly: true,
      handler: async (context) => (await run(config, context, context.input)) as Calls[Name]["output"]
    })

  const { inputs } = config
  return defineFeature({
    id: "scheduling",
    schema: schedulingSchema,
    http: schedulingHttp,
    events: schedulingEvents<TypeData, Data, Fields>(),
    subjects: schedulingSubjects(config),
    options,
    on: {
      scheduling: {
        "event.due": async (event, context) => {
          await runTimer(engineFor(config, event, context), event.data)
        },
        "series.due": async (event, context) => {
          await runSeriesTimer(engineFor(config, event, context), event.data)
        },
        "request.expire": async (event, context) => {
          await expireRequest(engineFor(config, event, context), event.data)
        },
        "offer.expire": async (event, context) => {
          await expireOffer(engineFor(config, event, context), event.data)
        },
        "waitlist.continue": async (event, context) => {
          await continueWaitlist(engineFor(config, event, context), event.data)
        },
        "change.continue": async (event, context) => {
          await continueChange(engineFor(config, event, context), event.data)
        },
        "removal.continue": async (event, context) => {
          await continueRemoval(engineFor(config, event, context), event.data)
        }
      } satisfies EventHandlers<SchedulingEventData, SentEvents>
    },
    actions: {
      /**
       * Lists the event types someone can see, the oldest first, each with what they can do with it. Archived ones are
       * left out, unless it asks for those.
       */
      listEventTypes: action("listEventTypes", inputs.listEventTypes, listEventTypes),
      /**
       * Makes an event type: something people can book again and again, such as a 30-minute call.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN The app's rules don't let them make one, or not with these hosts.
       */
      createEventType: action("createEventType", inputs.createEventType, createEventType),
      /**
       * Reads an event type, and what the caller can do with it.
       * @throws UNAUTHENTICATED The caller isn't signed in, and visitors can't see it.
       * @throws NOT_FOUND It doesn't exist, or the caller can't see it.
       */
      getEventType: action("getEventType", inputs.eventType, getEventType),
      /**
       * Changes the settings of an event type, or archives it. What's already booked stays as it is.
       *
       * A field that's left out doesn't change: the defaults that fields name are for a new event type. A list, `hours`
       * and `metadata` are replaced as a whole.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN Only its managers can change it, and only to hosts they could make one for.
       * @throws NOT_FOUND It doesn't exist, or the caller can't see it.
       * @throws CONFLICT Too many people are changing it at once. Try again.
       */
      updateEventType: action("updateEventType", inputs.updateEventType, updateEventType),
      /**
       * Lists the times that are open between two dates: to book an event type, to move a booking, or when people and
       * resources are all free.
       *
       * Ask about an `eventTypeId`, or about `userIds`, `resourceIds` or both. `durationMinutes` only goes without an
       * `eventTypeId`, and `hostId`, `attendeeIds`, `bookingId` and `eventId` only with one.
       *
       * To move a booking, send its `bookingId` with the `eventTypeId` that was booked, and leave out `resourceIds` and
       * `attendeeIds`. `eventId` and the `Booking-Key` only go with a `bookingId`.
       * @throws UNAUTHENTICATED The caller isn't signed in, and visitors can't book the event type, or it asks about
       * people, or about resources without an `eventTypeId`.
       * @throws FORBIDDEN They can't book it or move that booking, can't ask about those people or resources, or name a
       * `hostId` without being a host or manager.
       * @throws NOT_FOUND The event type, the booking or its date doesn't exist, or the caller can't see it.
       */
      getAvailability: action("getAvailability", inputs.getAvailability, getAvailability),
      /**
       * Lists when some rooms or other resources are taken or closed, by when that starts, such as to show each room's
       * day. A request that waits for an answer takes them too. It's for the members of their organization. An event that
       * the caller can't see has no `eventId` and no `title`.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN They aren't a member of an organization.
       */
      listBusyTimes: action("listBusyTimes", inputs.listBusyTimes, listBusyTimes),
      /**
       * Lists the events someone can see, by when they start: the ones ahead, unless it asks for another time.
       * @throws UNAUTHENTICATED A visitor didn't say whose events to list, such as with an `orgId`.
       */
      listEvents: action("listEvents", inputs.listEvents, listEvents),
      /**
       * Makes an event with a time of its own, such as a class. With a `recurrence` it's a series, and this answers
       * with its first date.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN The app's rules don't let them make one, or not with these hosts.
       * @throws TAKEN Another event has a resource then, or it's closed. In `issues`, each `path` has the start of the
       * date and the resource's id, and `reason` is `taken` or `closed`. `allowConflicts` makes it anyway.
       * @throws CLOSED The time has passed.
       * @throws CONFLICT Too many people are changing the same thing at once. Try again.
       */
      createEvent: action("createEvent", inputs.createEvent, createEvent),
      /**
       * Reads an event, and what the caller can do with it.
       * @throws UNAUTHENTICATED The caller isn't signed in, and visitors can't see it.
       * @throws NOT_FOUND It doesn't exist, or the caller can't see it.
       */
      getEvent: action("getEvent", inputs.getEvent, getEvent),
      /**
       * Changes or moves an event for everyone in it, or brings a cancelled one back. In a series, only this date
       * changes.
       *
       * A field that's left out doesn't change: the defaults that fields name are for a new event. A list, `metadata` and a
       * `waitlist` are replaced as a whole, and what's left out of a `waitlist` gets its default again.
       *
       * In a series that's booked as a whole, some settings are for all of it and can't be sent here, also when they
       * stay the same: `capacity`, `waitlist`, `isPublic`, `opensAt`, `closesAt`, `minimumBookingNotice`,
       * `requiresConfirmation`, `confirmWithin`, `minimumCancellationNotice` and `disableCancelling`. Change those with
       * `updateSeries`.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN Only its hosts and managers can change it, and only a manager can add a host.
       * @throws NOT_FOUND It doesn't exist, or the caller can't see it.
       * @throws TAKEN Another event has a resource then, or it's closed. In `issues`, each `path` has the event's id
       * and the resource's, and `reason` is `taken` or `closed`. `allowConflicts` changes it anyway.
       * @throws CLOSED It has started, or the new time has passed.
       * @throws CONFLICT It was cancelled, nobody has a place in it any more, or too many people are changing it at
       * once.
       */
      updateEvent: action("updateEvent", inputs.updateEvent, updateEvent),
      /**
       * Cancels an event for everyone in it. It can still be read, with the reason.
       *
       * Cancelling it again changes nothing, and the first `reason` stays.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN Only its hosts and managers can cancel it.
       * @throws NOT_FOUND It doesn't exist, or the caller can't see it.
       * @throws CLOSED It has started.
       * @throws CONFLICT Too many people are changing it at once. Try again.
       */
      cancelEvent: action("cancelEvent", inputs.cancelEvent, cancelEvent),
      /**
       * Invites people to an event. Whoever is in it already isn't told again.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN Only its hosts and managers can invite people. Outside an organization, they can't name
       * anyone by `userId`.
       * @throws NOT_FOUND It doesn't exist, or the caller can't see it.
       * @throws CLOSED It has started.
       * @throws CONFLICT It was cancelled, its series is booked as a whole, or too many people are changing it at once.
       */
      invite: action("invite", inputs.invite, invite),
      /**
       * Lists the people in an event. Hosts and managers also see how many gave each answer, and everyone's details.
       * Others see names, when the event shows them.
       * @throws UNAUTHENTICATED The caller isn't signed in, and sent no `Booking-Key` of a booking that has a place in
       * it or was invited. One that's still waiting, or was declined or cancelled, doesn't count.
       * @throws FORBIDDEN They can't see who's in it, or can't pick people by their status, their answer or whether
       * they came.
       * @throws NOT_FOUND The event doesn't exist, or the caller can't see it.
       */
      listAttendees: action("listAttendees", inputs.listAttendees, listAttendees),
      /**
       * Marks who came to an event and who didn't.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN Only its hosts and managers can say who came.
       * @throws NOT_FOUND The event doesn't exist, or the caller can't see it.
       * @throws CLOSED It hasn't started, so nobody can have missed it.
       * @throws CONFLICT It was cancelled, or someone in the list isn't in it any more.
       */
      markAttendance: action("markAttendance", inputs.markAttendance, markAttendance),
      /**
       * Lists the series someone can see, each once, by their first date. The ones that are over are left out, unless
       * it asks for another time.
       * @throws UNAUTHENTICATED A visitor didn't say whose series to list, such as with an `orgId`.
       */
      listSeries: action("listSeries", inputs.listSeries, listSeries),
      /**
       * Reads a series, and what the caller can do with it. Its dates are in `listEvents`.
       * @throws UNAUTHENTICATED The caller isn't signed in, and visitors can't see it.
       * @throws NOT_FOUND It doesn't exist, or the caller can't see it.
       */
      getSeries: action("getSeries", inputs.getSeries, getSeries),
      /**
       * Changes every date of a series that's still ahead, or those from one date on. What was changed on one date
       * alone stays, and so does a date that was moved or cancelled alone.
       *
       * A field that's left out doesn't change: the defaults that fields name are for a new event. A list, `metadata` and a
       * `waitlist` are replaced as a whole, and what's left out of a `waitlist` gets its default again.
       *
       * When it's booked as a whole, these can't be sent with a `fromEventId`, also when they stay the same:
       * `capacity`, `waitlist`, `isPublic`, `opensAt`, `closesAt`, `minimumBookingNotice`,
       * `requiresConfirmation`, `confirmWithin`, `minimumCancellationNotice` and `disableCancelling`.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN Only its hosts and managers can change it, and only a manager can add a host.
       * @throws NOT_FOUND The series or the date doesn't exist, or the caller can't see it.
       * @throws TAKEN Another event has a resource then, or it's closed. In `issues`, each `path` has the id of the
       * date, or the start of a new one, and the resource's id, and `reason` is `taken` or `closed`. `allowConflicts`
       * changes it anyway.
       * @throws CLOSED Every date has started, the date to start from has, or the new time has passed.
       * @throws CONFLICT The dates ahead all have times of their own, or too many people are changing it at once.
       */
      updateSeries: action("updateSeries", inputs.updateSeries, updateSeries),
      /**
       * Cancels every date of a series that's still ahead, or those from one date on.
       *
       * A date that's cancelled already keeps its `reason`.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN Only its hosts and managers can cancel it.
       * @throws NOT_FOUND The series or the date doesn't exist, or the caller can't see it.
       * @throws CLOSED Every date has started, or the date to start from has.
       * @throws CONFLICT Too many people are changing it at once. Try again.
       */
      cancelSeries: action("cancelSeries", inputs.cancelSeries, cancelSeries),
      /**
       * Invites people to every date of a series that's still ahead, or to those from one date on. Whoever is in it
       * already isn't told again.
       *
       * A long series takes fewer people in one call: the people times the dates can be 1,000 at most, unless the app
       * changes that. With 50 dates, that's 20 people.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN Only its hosts and managers can invite people. Outside an organization, they can't name
       * anyone by `userId`.
       * @throws NOT_FOUND The series or the date doesn't exist, or the caller can't see it.
       * @throws CLOSED Every date has started, or the date to start from has.
       * @throws CONFLICT Every date ahead was cancelled, it's booked as a whole and this names a date to start from, or
       * too many people are changing it at once.
       */
      inviteToSeries: action("inviteToSeries", inputs.inviteToSeries, inviteToSeries),
      /**
       * Lists the people in a series that's booked as a whole, each once, and how many gave each answer.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN Only its hosts and managers can see who's in it.
       * @throws NOT_FOUND It doesn't exist, or the caller can't see it.
       * @throws CONFLICT It's booked by the date. Use `listAttendees` for one of them.
       */
      listSeriesAttendees: action("listSeriesAttendees", inputs.listSeriesAttendees, listSeriesAttendees),
      /**
       * Gives a list of people a place on every date of a series that's still ahead. Whoever doesn't fit comes back in
       * `noRoom`.
       *
       * A long series takes fewer people in one call: the people times the dates can be 1,000 at most, unless the app
       * changes that. With 50 dates, that's 20 people.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN Only its hosts and managers can add people. Outside an organization, they can't name anyone
       * by `userId`.
       * @throws NOT_FOUND It doesn't exist, or the caller can't see it.
       * @throws CLOSED There are no dates left to book, also when a series that's booked by the date was cancelled.
       * @throws CONFLICT It's booked as a whole and was cancelled, or too many people are changing it at once.
       */
      addSeriesAttendees: action("addSeriesAttendees", inputs.addSeriesAttendees, addSeriesAttendees),
      /**
       * Lists the bookings someone made, hosts or can see by the app's rules, by when they start: the ones ahead,
       * unless it asks for another time.
       *
       * Each has up to 10 of its dates. `getBooking` has them all.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       */
      listBookings: action("listBookings", inputs.listBookings, listBookings),
      /**
       * Books a time of an event type, a place in an event, or a place in a series. It can join the waitlist when
       * that's full.
       *
       * Name exactly one of `eventTypeId`, `eventId` and `seriesId`. An `eventTypeId` needs a `startTime`. With an
       * `eventId` it's optional, and is the start that was shown. With a `seriesId` it can't be sent. `hostId`,
       * `resourceIds`, `attendeeIds` and `recurrenceCount` only go with an `eventTypeId`, and `waitlist: true` doesn't.
       *
       * Send the same `Idempotency-Key` to try again safely: it answers with the first booking. Without one, the same
       * call can book twice: for someone without an account, and for a time of an event type without a `capacity`,
       * where it's `TAKEN` or books another host who's free.
       *
       * In an event, a series, or an event type with a `capacity`, someone with an account who has the place already
       * keeps the booking they have, unchanged, and that's the answer. When they were invited, or a place is held for
       * them from the waitlist, this takes it. In a series that's booked by the date, a new booking has the dates they
       * didn't have yet.
       *
       * The status is 201 also when the answer is a booking that was there already. Its `createdAt` says when it was
       * made.
       *
       * When some dates can't be booked, or a resource is in the way, the error's `issues` has one for each. Its `path`
       * has the id of the date, or the start of a new one, and the resource's id when it's about a resource.
       * `skipTaken` books the other dates.
       * @throws UNAUTHENTICATED The caller isn't signed in, and visitors can't book it, or they name `attendeeIds`.
       * @throws FORBIDDEN They can't book it, or it's for a host or manager, such as to book for someone else.
       * @throws NOT_FOUND What it books doesn't exist, or the caller can't see it.
       * @throws TAKEN The time was just taken, or a host, a resource or someone who comes along isn't free then.
       * Only a host or manager is told which resource: `issues` then has its id in the `path`, and a `reason` of `taken`
       * or `closed`.
       * @throws FULL Every place is taken, or the waitlist is full too.
       * @throws CLOSED Booking isn't open now, it has started, its waitlist has closed, or the series has no dates
       * left. One that's booked by the date and was cancelled has none left either.
       * @throws CONFLICT It was cancelled or moved, it's a date of a series that's booked as a whole, the `eventId` is
       * of a time that's for one booking, whoever it's for has a place already and `attendeeIds` names someone who
       * doesn't, the `Idempotency-Key` belongs to another booking, or too many people are booking it at once. Use
       * `invite` to add people to an event that's there.
       */
      book: action("book", inputs.book, book),
      /**
       * Reads a booking with all its dates, and what the caller can do with it. Without an account, the `Booking-Key`
       * opens it.
       * @throws NOT_FOUND It doesn't exist, or the caller can't see it. Someone who isn't signed in needs its
       * `Booking-Key`.
       */
      getBooking: action("getBooking", inputs.getBooking, getBooking),
      /**
       * Changes the name, address, time zone or answers of whoever booked. A new address replaces the booking's `key`,
       * whoever changes it, and the old one stops working.
       *
       * A field that's left out doesn't change, and `additionalFields` are replaced as a whole. The answer has the new
       * `key` when the old one was sent. Without an account, the same call sent again with the old one is `NOT_FOUND`.
       * @throws FORBIDDEN Only whoever booked it, its hosts and its managers can change it.
       * @throws NOT_FOUND It doesn't exist, or the caller can't see it. Someone who isn't signed in needs its
       * `Booking-Key`.
       * @throws CONFLICT Too many people are changing it at once. Try again.
       */
      updateBooking: action("updateBooking", inputs.updateBooking, updateBooking),
      /**
       * Cancels every date of a booking that can still be cancelled, or those from one date on. It can still be read,
       * with the reason.
       *
       * A date that was given up already keeps its `reason`. One that a host cancelled is given up too, so they aren't
       * in it if it comes back.
       * @throws FORBIDDEN Only whoever booked it, its hosts and its managers can cancel it, and for some events only
       * the hosts and managers.
       * @throws NOT_FOUND The booking or the date doesn't exist, or the caller can't see it. Someone who isn't signed
       * in needs its `Booking-Key`.
       * @throws CLOSED Every date has started, or it's too late to cancel.
       * @throws CONFLICT It's of a series that's booked as a whole and this names a date to start from, or too many
       * people are changing it at once.
       */
      cancelBooking: action("cancelBooking", inputs.cancelBooking, cancelBooking),
      /**
       * Moves one date of a booking to another time, or to another date of the same series.
       *
       * Send a `startTime`, or a `toEventId` for another date of the same series. A date of a series that a host made
       * needs the `toEventId`, and `startTime` is then the start that was shown, and optional. A place in a single
       * event that a host made can't be moved: cancel it, and book another one.
       *
       * The date can have another `eventId` afterwards, so read it from the answer's `events` before the next call
       * about it. The same move sent again to the old address changes nothing.
       * @throws UNAUTHENTICATED The caller isn't signed in, and visitors can't book the date in `toEventId`.
       * @throws FORBIDDEN Only whoever booked it, its hosts and its managers can move it, and for some events only the
       * hosts and managers. It's also the answer when they can't book the date in `toEventId`, or send `allowConflicts`
       * and aren't a host or manager. Someone who was invited proposes another time with `answerBookingEvent`.
       * @throws NOT_FOUND The booking or one of the dates doesn't exist, or the caller can't see it. Someone who isn't
       * signed in needs its `Booking-Key`.
       * @throws TAKEN The time was just taken, or a host or a resource isn't free then. A host or manager
       * is told which resource: its id is in the `path` in `issues`, after the id of the date or its new start, and
       * `reason` is `taken` or `closed`.
       * @throws FULL Every place at the new time is taken.
       * @throws CLOSED It has started, the new time has passed or isn't open, or it's too late to move.
       * @throws CONFLICT It was cancelled or declined, it's still on the waitlist, it's a single event that a host
       * made, its series is booked as a whole, the other date isn't of the same series or was moved since it was shown,
       * they have a place at the new time already, or too many people are changing it at once.
       */
      rescheduleBooking: action("rescheduleBooking", inputs.rescheduleBooking, rescheduleBooking),
      /**
       * Asks whoever booked to move one date. With a `maybe` they keep the old time until they do, and with a `no` it's
       * free at once.
       *
       * It's only for a time that one person booked from an event type without a `capacity`. Move any other event with
       * `updateEvent`.
       * @throws FORBIDDEN Only its hosts and managers can ask.
       * @throws NOT_FOUND The booking or the date doesn't exist, or the caller can't see it.
       * @throws TAKEN The time it proposes isn't free. When it's a resource, the `path` in `issues` has the id of the
       * date and the resource's id, and `reason` is `taken` or `closed`.
       * @throws CLOSED It has started.
       * @throws CONFLICT It was cancelled, a host made it, it has a `capacity`, they were invited to it, a `no` has
       * freed the time already, or too many people are changing it at once.
       */
      requestReschedule: action("requestReschedule", inputs.requestReschedule, requestReschedule),
      /**
       * Cancels one date of a booking, and leaves its others.
       *
       * Giving it up again changes nothing, and the first `reason` stays. When a host had cancelled the date, this
       * gives up their place in it, so they aren't in it if it comes back.
       * @throws FORBIDDEN Only whoever booked it, its hosts and its managers can cancel it, and for some events only
       * the hosts and managers.
       * @throws NOT_FOUND The booking or the date doesn't exist, or the caller can't see it. Someone who isn't signed
       * in needs its `Booking-Key`.
       * @throws CLOSED It has started, or it's too late to cancel.
       * @throws CONFLICT It's of a series that's booked as a whole, or too many people are changing it at once.
       */
      cancelBookingEvent: action("cancelBookingEvent", inputs.cancelBookingEvent, cancelBookingEvent),
      /**
       * Says whether they're coming on one date.
       *
       * Someone who was invited can answer `yes`, `no` or `maybe`, and propose another time. Someone who booked can
       * only say `yes`, which keeps the time when a host asked for another. To give it up, they use
       * `cancelBookingEvent`. In a series that's booked as a whole, anyone with a place can give any answer for one
       * date, and keeps their place in the series. For a place that's held from the waitlist, `yes` takes it and `no`
       * gives it up. Sending the same answer and `comment` again changes nothing.
       * @throws FORBIDDEN Only whoever the booking is for can answer.
       * @throws NOT_FOUND The booking or the date doesn't exist, or the caller can't see it. Someone who isn't signed
       * in needs its `Booking-Key`.
       * @throws FULL Every place is taken.
       * @throws CLOSED It has started.
       * @throws CONFLICT It was cancelled, the place wasn't confirmed in time, they have no place yet in a series
       * that's booked as a whole, or too many people are changing it at once. `answerInvitation` answers an invitation
       * to all of that series.
       */
      answerBookingEvent: action("answerBookingEvent", inputs.answerBookingEvent, answerBookingEvent),
      /**
       * Answers an invitation, or the offer of a place from the waitlist, for every date ahead that it's about.
       *
       * For a place that's held from the waitlist, `yes` takes it and `no` gives it up. Only someone who was invited
       * can answer `maybe`. A `proposedTime` only goes with an invitation that has one date left. For one of several,
       * use `answerBookingEvent`. Sending the same answer and `comment` again changes nothing.
       * @throws FORBIDDEN Only whoever the booking is for can answer.
       * @throws NOT_FOUND It doesn't exist, or the caller can't see it. Someone who isn't signed in needs its
       * `Booking-Key`.
       * @throws FULL Every place is taken.
       * @throws CLOSED It has started, or the place wasn't confirmed in time.
       * @throws CONFLICT It was cancelled, it isn't an invitation, or too many people are changing it at once.
       */
      answerInvitation: action("answerInvitation", inputs.answerInvitation, answerInvitation),
      /**
       * Confirms or declines a booking that waits for a host. Name the `requestId` that was shown, so nobody answers
       * what they haven't seen.
       *
       * The same answer sent again changes nothing.
       * @throws FORBIDDEN Only its hosts and managers can answer, or only an approval in the app can.
       * @throws NOT_FOUND It doesn't exist, or the caller can't see it.
       * @throws CLOSED Nobody answered in time, so it was declined.
       * @throws CONFLICT Someone gave the other answer already, it changed since the page showed it, or too many people
       * are changing it at once.
       */
      answerRequest: action("answerRequest", inputs.answerRequest, answerRequest),
      /**
       * Gives someone a place from the waitlist, on every date they wait for, even when others joined the list before
       * them.
       *
       * It also goes past the `capacity`. In a series that's booked by the date, it leaves out the dates that the
       * caller doesn't host or manage, and those with as many people as one event can have: the `status` of each date
       * in `events` says which they got. A date they have a place on already stays as it is.
       * @throws FORBIDDEN Only its hosts and managers can do this.
       * @throws NOT_FOUND It doesn't exist, or the caller can't see it.
       * @throws FULL Every place is taken, the extra ones for hosts too.
       * @throws CLOSED Their time on the waitlist is up.
       * @throws CONFLICT They have no place and aren't on the waitlist, it was cancelled, or too many people are
       * changing it at once.
       */
      promoteBooking: action("promoteBooking", inputs.promoteBooking, promoteBooking),
      /**
       * Gives someone a place from the waitlist on one date, even when others joined the list before them.
       *
       * It also goes past the `capacity`. Someone who has a place there already keeps it, and nothing changes.
       * @throws FORBIDDEN Only its hosts and managers can do this.
       * @throws NOT_FOUND The booking or the date doesn't exist, or the caller can't see it.
       * @throws FULL Every place is taken, the extra ones for hosts too.
       * @throws CLOSED Their time on the waitlist is up.
       * @throws CONFLICT They have no place and aren't on the waitlist, it was cancelled, its series is booked as a
       * whole, or too many people are changing it at once. In such a series, `promoteBooking` gives them all of it.
       */
      promoteBookingEvent: action("promoteBookingEvent", inputs.promoteBookingEvent, promoteBookingEvent),
      /**
       * Lists someone's schedules, the default one first: the caller's own, unless it names someone else. With a
       * `userId` of `null` it lists when each location of the organization is open.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN They can't see these hours.
       */
      listSchedules: action("listSchedules", inputs.listSchedules, listSchedules),
      /**
       * Makes a schedule: the hours when someone can be booked, or when a location is open.
       *
       * `isDefault` is required for a person's hours, which are the caller's own without a `userId`. For a location's,
       * send `userId: null` and leave out `isDefault` and `maxPerDay`.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN They can't set these hours.
       * @throws CONFLICT Too many people are changing the same schedules at once. Try again.
       */
      createSchedule: action("createSchedule", inputs.createSchedule, createSchedule),
      /**
       * Reads a schedule, and whether the caller can change it.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws NOT_FOUND It doesn't exist, or the caller can't see it.
       */
      getSchedule: action("getSchedule", inputs.schedule, getSchedule),
      /**
       * Changes a schedule. What's already booked stays, even outside the new hours.
       *
       * A field that's left out doesn't change. `hours` and `overrides` are replaced as a whole.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN They can see these hours but can't change them.
       * @throws NOT_FOUND It doesn't exist, or the caller can't see it.
       * @throws CONFLICT Too many people are changing it at once. Try again.
       */
      updateSchedule: action("updateSchedule", inputs.updateSchedule, updateSchedule),
      /**
       * Deletes a schedule. What's already booked stays.
       *
       * A host whom an event type books by it goes back to their default one. Without one, they have no open times
       * there.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN They can see these hours but can't change them.
       * @throws NOT_FOUND It doesn't exist, or the caller can't see it.
       * @throws CONFLICT It's someone's default one, or a location's that an event type or a resource goes by.
       */
      deleteSchedule: action("deleteSchedule", inputs.schedule, deleteSchedule),
      createResource: serverAction("createResource", inputs.createResource, createResource),
      updateResource: serverAction("updateResource", inputs.updateResource, updateResource),
      deleteResource: serverAction("deleteResource", inputs.deleteResource, deleteResource),
      getBookingKeys: serverAction("getBookingKeys", inputs.getBookingKeys, getBookingKeys),
      moveUser: serverAction("moveUser", inputs.moveUser, moveUser),
      removeUser: serverAction("removeUser", inputs.removeUser, removeUser),
      removePerson: serverAction("removePerson", inputs.removePerson, removePerson),
      removeOrganization: serverAction("removeOrganization", inputs.removeOrganization, removeOrganization)
    }
  })
}

/** The scheduling feature as `scheduling()` returns it. */
export type SchedulingFeature<
  TypeData extends MaybeSchema = MaybeSchema,
  Data extends MaybeSchema = MaybeSchema,
  Fields extends MaybeSchema = MaybeSchema
> = ReturnType<typeof createFeature<TypeData, Data, Fields>>

/**
 * Lets people book time: the hours they're open, what can be booked, and the bookings themselves. A time is never
 * booked twice, unless a host asks for it. Scheduling sends no emails: the app does, from its messages.
 */
export function scheduling<
  TypeData extends MaybeSchema = undefined,
  Data extends MaybeSchema = undefined,
  Fields extends MaybeSchema = undefined
>(
  options: SchedulingOptions<TypeData, Data, Fields> = {}
  // Without this, an app that gives no schema gets a guess from where the call stands.
): SchedulingFeature<NoInfer<TypeData>, NoInfer<Data>, NoInfer<Fields>> {
  return createFeature<TypeData, Data, Fields>(options)
}
