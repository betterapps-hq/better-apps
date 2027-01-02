import { createRepository, queryClientFor } from "@better-apps/query"
import type { BetterApp } from "better-apps"
import type { QueryData } from "better-apps/client"
import { accessKey } from "./accessKey"
import type { OutputOf, ReadName, PagedName, ReadInput } from "./client"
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

export type Reads<App> = { [K in ReadName]: { input: ReadInput<App, K>; output: OutputOf<App, K> } }

export function schedulingReads<App = BetterApp>() {
  return createRepository<Reads<App>, PagedName, Reads<BetterApp>>({
    feature: "scheduling",
    key: identity,
    access: accessKey,
    read: (client, name, input, signal) => schedulingCalls(client).read(name, input, signal)
  }).endpoints((build) => ({
    listEventTypes: build.infiniteQuery("listEventTypes", { rows: "eventTypes" }),
    eventType: build.query("getEventType"),
    availability: build.query("getAvailability"),
    busyTimes: build.query("listBusyTimes"),
    listEvents: build.infiniteQuery("listEvents", { rows: "events" }),
    event: build.query("getEvent"),
    listAttendees: build.infiniteQuery("listAttendees", { rows: "attendees" }),
    listSeries: build.infiniteQuery("listSeries", { rows: "series" }),
    series: build.query("getSeries"),
    listSeriesAttendees: build.infiniteQuery("listSeriesAttendees", { rows: "attendees" }),
    listBookings: build.infiniteQuery("listBookings", { rows: "bookings" }),
    booking: build.query("getBooking"),
    listSchedules: build.query("listSchedules"),
    schedule: build.query("getSchedule")
  }))
}
