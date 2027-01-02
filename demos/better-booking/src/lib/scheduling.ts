// The scheduling feature's hooks, with this app's own data on event types, classes and bookings.
import type { OutputOf } from "@better-apps/scheduling/client"
import { createSchedulingRepository } from "@better-apps/scheduling/react"
import type { App } from "../appTypes"

export const {
  useAvailability,
  useBooking,
  useBookings,
  useBusyTimes,
  useEvent,
  useEvents,
  useSeries,
  useSeriesList,
  useAttendees,
  useEventType,
  useEventTypes,
  useSchedule,
  useSchedules
} = createSchedulingRepository<App>().views

/** A booking in a list, with its dates and what the person looking can do. */
export type BookingEntry = OutputOf<App, "listBookings">["bookings"][number]
export type Booking = BookingEntry["booking"]
/** One of a booking's dates. */
export type BookingEvent = BookingEntry["events"][number]
/** A booking on the calendar, or one date of a class. */
export type CalendarEvent = OutputOf<App, "listEvents">["events"][number]
/** A time that a room can't be had, because something is in it or its building is closed. */
export type BusyTime = OutputOf<App, "listBusyTimes">["busyTimes"][number]
export type EventType = OutputOf<App, "getEventType">["eventType"]
/** The same in a list, with what the person looking can do. */
export type EventTypeEntry = OutputOf<App, "listEventTypes">["eventTypes"][number]
/** A class, or an appointment that repeats. */
export type Series = OutputOf<App, "getSeries">["series"]
/** The same in a list, with what the person looking can do. */
export type SeriesEntry = OutputOf<App, "listSeries">["series"][number]
export type Attendee = OutputOf<App, "listAttendees">["attendees"][number]
export type Schedule = OutputOf<App, "listSchedules">["schedules"][number]
