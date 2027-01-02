import { createRepository, query, mutation, command, pages, queryClientFor, type ReadOptions } from "@better-apps/query"
import type { BetterApp } from "better-apps"
import type { BetterAppsClient, QueryData } from "better-apps/client"
import { accessKey } from "./accessKey"
import {
  createSchedulingClient,
  type InputOf,
  type OutputOf,
  type ReadInput,
  type ReadName,
  type PagedName,
  type WriteName
} from "./client"
import { schedulingCalls } from "./clientCalls"

// Only an opaque, session-local identifier can appear in devtools and dehydrated keys.
const guestScopes = new WeakMap<object, Map<string, string>>()
function identity(input: object, client?: object) {
  const { key, ...fields } = input as QueryData
  if (typeof key !== "string") {
    return fields
  }
  if (!client) {
    throw new Error("Guest booking keys need a client.")
  }
  const cache = queryClientFor(client)
  const scopes = guestScopes.get(cache) ?? new Map<string, string>()
  guestScopes.set(cache, scopes)
  const guest = scopes.get(key) ?? crypto.randomUUID()
  scopes.set(key, guest)
  return { ...fields, guest }
}

export function createSchedulingRepository<App = BetterApp>() {
  function options<K extends ReadName>(name: K): ReadOptions<ReadInput<App, K>, OutputOf<App, K>> {
    return {
      key: identity,
      access: (input) => accessKey(name, input),
      read: (client, input, signal) =>
        schedulingCalls(client).read(name, input as QueryData, signal) as Promise<OutputOf<App, K>>
    }
  }
  function read<K extends Exclude<ReadName, PagedName>>(name: K) {
    return query("scheduling", name, options(name))
  }
  function list<K extends PagedName>(name: K) {
    const config = options(name)
    return pages<ReadInput<App, K>, OutputOf<App, K>>("scheduling", name, {
      ...config,
      read: (client, input, signal, cursor) => config.read(client, cursor ? { ...input, cursor } : input, signal)
    })
  }
  // A booking can move between hosts, resources and calendar ranges.
  function change<K extends WriteName>(name: K) {
    return {
      write: (client: object, input: InputOf<App, K>) =>
        createSchedulingClient<App>(client as BetterAppsClient<App>).write(name, input),
      invalidates: []
    }
  }
  function write<K extends WriteName>(name: K) {
    return mutation("scheduling", name, change(name))
  }
  function guest<K extends WriteName>(name: K) {
    return command("scheduling", name, change(name))
  }
  return createRepository({
    feature: "scheduling",
    endpoints: {
      listEventTypes: list("listEventTypes"),
      eventType: read("getEventType"),
      createEventType: write("createEventType"),
      updateEventType: write("updateEventType"),

      availability: read("getAvailability"),
      busyTimes: read("listBusyTimes"),
      listEvents: list("listEvents"),
      event: read("getEvent"),
      createEvent: write("createEvent"),
      updateEvent: write("updateEvent"),
      cancelEvent: write("cancelEvent"),

      listAttendees: list("listAttendees"),
      invite: write("invite"),
      markAttendance: write("markAttendance"),
      listSeries: list("listSeries"),
      series: read("getSeries"),
      listSeriesAttendees: list("listSeriesAttendees"),
      updateSeries: write("updateSeries"),
      cancelSeries: write("cancelSeries"),
      inviteToSeries: write("inviteToSeries"),
      addSeriesAttendees: write("addSeriesAttendees"),

      listBookings: list("listBookings"),
      booking: read("getBooking"),
      book: guest("book"),
      updateBooking: guest("updateBooking"),
      cancelBooking: guest("cancelBooking"),
      rescheduleBooking: guest("rescheduleBooking"),
      requestReschedule: guest("requestReschedule"),
      cancelBookingEvent: guest("cancelBookingEvent"),
      answerBookingEvent: guest("answerBookingEvent"),
      answerInvitation: guest("answerInvitation"),
      answerRequest: guest("answerRequest"),
      promoteBooking: guest("promoteBooking"),
      promoteBookingEvent: guest("promoteBookingEvent"),

      listSchedules: read("listSchedules"),
      schedule: read("getSchedule"),
      createSchedule: write("createSchedule"),
      updateSchedule: write("updateSchedule"),
      deleteSchedule: write("deleteSchedule")
    }
  })
}
