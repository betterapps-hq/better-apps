import { createRepository, dispatch } from "@better-apps/query"
import type { BetterApp } from "better-apps"
import { createSchedulingClient, type WriteName, type InputOf, type OutputOf } from "./client"
import { schedulingReads } from "./queries"

export type { Reads } from "./queries"
export type Writes<App> = { [K in WriteName]: { input: InputOf<App, K>; output: OutputOf<App, K> } }

export function createSchedulingRepository<App = BetterApp>() {
  return createRepository({
    reads: schedulingReads<App>(),
    workflow: dispatch<Writes<App>>(createSchedulingClient<App>)
  }).endpoints((build) => ({
    createEventType: build.mutation("createEventType"),
    updateEventType: build.mutation("updateEventType"),
    createEvent: build.mutation("createEvent"),
    updateEvent: build.mutation("updateEvent"),
    cancelEvent: build.mutation("cancelEvent"),
    invite: build.mutation("invite"),
    markAttendance: build.mutation("markAttendance"),
    updateSeries: build.mutation("updateSeries"),
    cancelSeries: build.mutation("cancelSeries"),
    inviteToSeries: build.mutation("inviteToSeries"),
    addSeriesAttendees: build.mutation("addSeriesAttendees"),
    book: build.command("book"),
    updateBooking: build.command("updateBooking"),
    cancelBooking: build.command("cancelBooking"),
    rescheduleBooking: build.command("rescheduleBooking"),
    requestReschedule: build.command("requestReschedule"),
    cancelBookingEvent: build.command("cancelBookingEvent"),
    answerBookingEvent: build.command("answerBookingEvent"),
    answerInvitation: build.command("answerInvitation"),
    answerRequest: build.command("answerRequest"),
    promoteBooking: build.command("promoteBooking"),
    promoteBookingEvent: build.command("promoteBookingEvent"),
    createSchedule: build.mutation("createSchedule"),
    updateSchedule: build.mutation("updateSchedule"),
    deleteSchedule: build.mutation("deleteSchedule")
  }))
}
