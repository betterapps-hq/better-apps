// The addresses of scheduling's calls. The server and the browser share this list, so nothing from the server is in it.
import type { FeatureHttp } from "better-apps"

// Whoever booked without an account sends their booking's key in a header, since an address ends up in logs.
const key = { key: "booking-key" } as const

const list = {
  limit: "number",
  mine: "boolean",
  hasEventType: "boolean",
  metadata: "json",
  hostId: "list",
  eventTypeId: "list",
  seriesId: "list",
  resourceId: "list",
  status: "list"
} as const

/** Where each call is, such as `GET /events/:eventId`. An app passes it to its client. */
export const schedulingHttp = {
  listEventTypes: {
    method: "GET",
    path: "/event-types",
    query: { limit: "number", isArchived: "boolean", resourceId: "list" }
  },
  createEventType: { method: "POST", path: "/event-types", created: "/event-types/:eventType.id" },
  getEventType: { method: "GET", path: "/event-types/:eventTypeId" },
  updateEventType: { method: "PATCH", path: "/event-types/:eventTypeId" },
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
    headers: key
  },
  listBusyTimes: { method: "GET", path: "/busy-times", query: { resourceIds: "list" } },
  listEvents: { method: "GET", path: "/events", query: list },
  createEvent: { method: "POST", path: "/events", created: "/events/:event.id" },
  getEvent: { method: "GET", path: "/events/:eventId" },
  updateEvent: { method: "PATCH", path: "/events/:eventId" },
  cancelEvent: { method: "PUT", path: "/events/:eventId/cancellation" },
  invite: { method: "POST", path: "/events/:eventId/invitations" },
  listAttendees: {
    method: "GET",
    path: "/events/:eventId/attendees",
    query: { limit: "number", status: "list", answer: "list", attended: "boolean" },
    headers: key
  },
  markAttendance: { method: "PATCH", path: "/events/:eventId/attendees" },
  listSeries: { method: "GET", path: "/series", query: list },
  getSeries: { method: "GET", path: "/series/:seriesId" },
  updateSeries: { method: "PATCH", path: "/series/:seriesId" },
  cancelSeries: { method: "PUT", path: "/series/:seriesId/cancellation" },
  inviteToSeries: { method: "POST", path: "/series/:seriesId/invitations" },
  listSeriesAttendees: {
    method: "GET",
    path: "/series/:seriesId/attendees",
    query: { limit: "number", status: "list", answer: "list" }
  },
  addSeriesAttendees: { method: "POST", path: "/series/:seriesId/attendees" },
  listBookings: {
    method: "GET",
    path: "/bookings",
    query: { ...list, answer: "list", additionalFields: "json" }
  },
  book: {
    method: "POST",
    path: "/bookings",
    created: "/bookings/:booking.id",
    headers: { idempotencyKey: "idempotency-key" }
  },
  getBooking: { method: "GET", path: "/bookings/:bookingId", headers: key },
  updateBooking: { method: "PATCH", path: "/bookings/:bookingId", headers: key },
  cancelBooking: { method: "PUT", path: "/bookings/:bookingId/cancellation", headers: key },
  rescheduleBooking: { method: "PUT", path: "/bookings/:bookingId/events/:eventId/time", headers: key },
  requestReschedule: { method: "PUT", path: "/bookings/:bookingId/events/:eventId/reschedule-request" },
  cancelBookingEvent: { method: "PUT", path: "/bookings/:bookingId/events/:eventId/cancellation", headers: key },
  answerBookingEvent: { method: "PUT", path: "/bookings/:bookingId/events/:eventId/answer", headers: key },
  answerInvitation: { method: "PUT", path: "/bookings/:bookingId/answer", headers: key },
  answerRequest: { method: "PUT", path: "/bookings/:bookingId/decision" },
  promoteBooking: { method: "PUT", path: "/bookings/:bookingId/promotion" },
  promoteBookingEvent: { method: "PUT", path: "/bookings/:bookingId/events/:eventId/promotion" },
  listSchedules: { method: "GET", path: "/schedules", query: { userId: "nullable" } },
  createSchedule: { method: "POST", path: "/schedules", created: "/schedules/:schedule.id" },
  getSchedule: { method: "GET", path: "/schedules/:scheduleId" },
  updateSchedule: { method: "PATCH", path: "/schedules/:scheduleId" },
  deleteSchedule: { method: "DELETE", path: "/schedules/:scheduleId" }
} as const satisfies FeatureHttp
