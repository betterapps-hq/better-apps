import { defineAction, defineFeature, type StandardSchemaV1 } from "better-apps"
import { addSeriesAttendees } from "./addAttendees.js"
import { answerRequest } from "./answerRequest.js"
import { answerBookingEvent, answerInvitation } from "./answers.js"
import { listAttendees, listSeriesAttendees, markAttendance } from "./attendees.js"
import { book } from "./book.js"
import type { SchedulingCalls } from "./calls.js"
import { cancelSeries } from "./cancelSeries.js"
import { cancelBooking, cancelBookingEvent, updateBooking } from "./changeBooking.js"
import { cancelEvent, getEvent, updateEvent } from "./changeEvent.js"
import { resolveConfig, type Config } from "./config.js"
import { createEvent } from "./createEvent.js"
import type { MaybeSchema } from "./data.js"
import { continueWaitlist, expireOffer, expireRequest, runTimer } from "./due.js"
import { engineFor, type Context } from "./engine.js"
import { schedulingEvents, type SchedulingEventData } from "./events.js"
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
          await runTimer(engineFor(config, event, context), event.data as SchedulingEventData["event.due"])
        },
        "series.due": async (event, context) => {
          await runSeriesTimer(engineFor(config, event, context), event.data as SchedulingEventData["series.due"])
        },
        "request.expire": async (event, context) => {
          await expireRequest(engineFor(config, event, context), event.data as SchedulingEventData["request.expire"])
        },
        "offer.expire": async (event, context) => {
          await expireOffer(engineFor(config, event, context), event.data as SchedulingEventData["offer.expire"])
        },
        "waitlist.continue": async (event, context) => {
          await continueWaitlist(
            engineFor(config, event, context),
            event.data as SchedulingEventData["waitlist.continue"]
          )
        },
        "change.continue": async (event, context) => {
          await continueChange(engineFor(config, event, context), event.data as SchedulingEventData["change.continue"])
        },
        "removal.continue": async (event, context) => {
          await continueRemoval(
            engineFor(config, event, context),
            event.data as SchedulingEventData["removal.continue"]
          )
        }
      }
    },
    actions: {
      listEventTypes: action("listEventTypes", inputs.listEventTypes, listEventTypes),
      createEventType: action("createEventType", inputs.createEventType, createEventType),
      getEventType: action("getEventType", inputs.eventType, getEventType),
      updateEventType: action("updateEventType", inputs.updateEventType, updateEventType),
      getAvailability: action("getAvailability", inputs.getAvailability, getAvailability),
      listEvents: action("listEvents", inputs.listEvents, listEvents),
      createEvent: action("createEvent", inputs.createEvent, createEvent),
      getEvent: action("getEvent", inputs.getEvent, getEvent),
      updateEvent: action("updateEvent", inputs.updateEvent, updateEvent),
      cancelEvent: action("cancelEvent", inputs.cancelEvent, cancelEvent),
      invite: action("invite", inputs.invite, invite),
      listAttendees: action("listAttendees", inputs.listAttendees, listAttendees),
      markAttendance: action("markAttendance", inputs.markAttendance, markAttendance),
      listSeries: action("listSeries", inputs.listSeries, listSeries),
      getSeries: action("getSeries", inputs.getSeries, getSeries),
      updateSeries: action("updateSeries", inputs.updateSeries, updateSeries),
      cancelSeries: action("cancelSeries", inputs.cancelSeries, cancelSeries),
      inviteToSeries: action("inviteToSeries", inputs.inviteToSeries, inviteToSeries),
      listSeriesAttendees: action("listSeriesAttendees", inputs.listSeriesAttendees, listSeriesAttendees),
      addSeriesAttendees: action("addSeriesAttendees", inputs.addSeriesAttendees, addSeriesAttendees),
      listBookings: action("listBookings", inputs.listBookings, listBookings),
      book: action("book", inputs.book, book),
      getBooking: action("getBooking", inputs.getBooking, getBooking),
      updateBooking: action("updateBooking", inputs.updateBooking, updateBooking),
      cancelBooking: action("cancelBooking", inputs.cancelBooking, cancelBooking),
      rescheduleBooking: action("rescheduleBooking", inputs.rescheduleBooking, rescheduleBooking),
      requestReschedule: action("requestReschedule", inputs.requestReschedule, requestReschedule),
      cancelBookingEvent: action("cancelBookingEvent", inputs.cancelBookingEvent, cancelBookingEvent),
      answerBookingEvent: action("answerBookingEvent", inputs.answerBookingEvent, answerBookingEvent),
      answerInvitation: action("answerInvitation", inputs.answerInvitation, answerInvitation),
      answerRequest: action("answerRequest", inputs.answerRequest, answerRequest),
      promoteBooking: action("promoteBooking", inputs.promoteBooking, promoteBooking),
      promoteBookingEvent: action("promoteBookingEvent", inputs.promoteBookingEvent, promoteBookingEvent),
      listSchedules: action("listSchedules", inputs.listSchedules, listSchedules),
      createSchedule: action("createSchedule", inputs.createSchedule, createSchedule),
      getSchedule: action("getSchedule", inputs.schedule, getSchedule),
      updateSchedule: action("updateSchedule", inputs.updateSchedule, updateSchedule),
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
 * Lets people book time: the hours they're open, what can be booked, and the bookings themselves. A time is never booked
 * twice, unless a host asks for it. Scheduling sends no emails: the app does, from its messages.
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
