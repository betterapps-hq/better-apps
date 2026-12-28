// Made-up records for the examples of scheduling's messages, which share them. Dates are ISO text, as messages have them.
import type { Serialized } from "better-apps/client"
import type { SchedulingEventData } from "./events.js"
import type {
  Attendee,
  Booking,
  BookingEvent,
  BookingStatus,
  EndedBy,
  EventSeries,
  EventType,
  Host,
  Person,
  ScheduledEvent,
  SharedSettings
} from "./records.js"

const orgId = "org_example"
const metadata = { topic: "Pricing" }
const madeAt = { createdAt: "2027-01-04T10:00:00.000Z", updatedAt: "2027-01-04T10:00:00.000Z" }
const alex = { userId: null, name: "Alex Kim", email: "alex@example.com", timeZone: "America/New_York" }

const settings: Serialized<SharedSettings> = {
  capacity: null,
  requiresConfirmation: false,
  confirmWithin: null,
  minimumRescheduleNotice: 0,
  minimumCancellationNotice: 0,
  disableRescheduling: false,
  disableCancelling: false,
  reminders: [{ recipient: "attendees", minutesBeforeEvent: 60 }],
  hideHostEmail: false,
  showAttendees: false,
  isLocationPublic: false,
  minimumBookingNotice: 120,
  opensAt: null,
  closesAt: null,
  isPublic: true
}

const exampleHost: Serialized<Host> = {
  userId: "user_example",
  name: "Maya Chen",
  image: null,
  email: "maya@example.com",
  timeZone: "Europe/London"
}

/** The person who booked, when they end or move something. */
const exampleAttendee: Serialized<EndedBy> = { type: "attendee", userId: null, name: alex.name, rule: null }

/** A host, when they do. */
const exampleByHost: Serialized<EndedBy> = {
  type: "user",
  userId: exampleHost.userId,
  name: exampleHost.name,
  rule: null
}

const exampleBooking: Serialized<Booking> = {
  id: "booking_example",
  orgId,
  status: "confirmed",
  requestId: null,
  waitlistPosition: null,
  answerBy: null,
  reason: null,
  endedBy: null,
  ...alex,
  isInvited: false,
  invitationComment: null,
  additionalFields: { company: "Acme" },
  ...madeAt
}

/** What a call and its place in a booking have in common. */
const call = {
  ...settings,
  waitlist: null,
  id: "event_example",
  orgId,
  eventTypeId: "event_type_example",
  seriesId: null,
  originalStartTime: null,
  bookedAsWhole: false,
  title: "Intro call",
  description: "Half an hour to get to know each other.",
  location: "https://meet.example.com/intro",
  startTime: "2027-01-11T15:00:00.000Z",
  endTime: "2027-01-11T15:30:00.000Z",
  timeZone: "Europe/London",
  hosts: [exampleHost],
  resourceIds: [],
  coming: 1,
  seatsLeft: 0,
  waitlisted: 0,
  sequence: 0,
  metadata,
  ...madeAt,
  reason: null,
  endedBy: null
}

/** A call that someone booked. */
const exampleEvent: Serialized<ScheduledEvent> = { ...call, status: "scheduled", booking: exampleBooking }

/** The same call, as one of the booking's events. */
const exampleBookingEvent: Serialized<BookingEvent> = {
  ...call,
  status: "confirmed",
  waitlistPosition: null,
  answerBy: null,
  answer: "yes",
  comment: null,
  proposedTime: null,
  attended: null,
  rescheduleRequest: null,
  canReschedule: true,
  canCancel: true
}

const examplePerson: Serialized<Person> = {
  bookingId: exampleBooking.id,
  ...alex,
  status: "confirmed",
  answer: "yes",
  additionalFields: exampleBooking.additionalFields,
  canReschedule: true,
  canCancel: true
}

/** Someone who came. */
const exampleGuest: Serialized<Attendee> = {
  id: "attendee_example",
  ...alex,
  status: "confirmed",
  bookingId: exampleBooking.id,
  isInvited: false,
  additionalFields: exampleBooking.additionalFields,
  answer: "yes",
  comment: null,
  proposedTime: null,
  answeredBefore: false,
  answerBy: null,
  waitlistPosition: null,
  attended: true
}

/** A class on Tuesdays. */
const exampleSeries: Serialized<EventSeries> = {
  ...settings,
  capacity: 12,
  waitlist: { size: 5, mustConfirm: true, confirmWithin: 120, closeBefore: 60 },
  id: "series_example",
  orgId,
  eventTypeId: null,
  status: "scheduled",
  title: "Pottery for beginners",
  description: null,
  location: "Studio 2",
  recurrence: "FREQ=WEEKLY;BYDAY=TU;COUNT=2",
  excludedDates: [],
  startTime: "2027-01-12T18:00:00.000Z",
  timeZone: "Europe/London",
  durationMinutes: 90,
  hosts: [exampleHost],
  resourceIds: ["room_example"],
  bookedAsWhole: false,
  seatsLeft: null,
  waitlisted: null,
  firstStartTime: "2027-01-12T18:00:00.000Z",
  lastStartTime: "2027-01-19T18:00:00.000Z",
  metadata: null,
  ...madeAt
}

const exampleEventType: Serialized<EventType> = {
  ...settings,
  id: call.eventTypeId,
  orgId,
  title: call.title,
  description: call.description,
  location: call.location,
  hosts: [{ ...exampleHost, scheduleId: null, isFixed: false, group: null }],
  availabilityMethod: "maxAvailability",
  scheduleId: null,
  resourceIds: [],
  durationMinutes: 30,
  intervalMinutes: null,
  bufferBefore: 0,
  bufferAfter: 10,
  availableDaysInFuture: 60,
  maxPerDay: null,
  hours: null,
  recurrence: null,
  maxOccurrences: 1,
  isPaused: false,
  isArchived: false,
  metadata,
  ...madeAt
}

// What the examples have in common.
const [first, second] = ["event_1_example", "event_2_example"] as const
const moved = { startTime: "2027-01-12T15:00:00.000Z", endTime: "2027-01-12T15:30:00.000Z" }
const before = { previousStartTime: exampleEvent.startTime, previousEndTime: exampleEvent.endTime }
const proposal = { answer: "maybe", comment: "Could we do Tuesday?", proposedTime: moved } as const
const booked = { booking: exampleBooking, events: [exampleBookingEvent], people: [examplePerson] }
const planned = { event: exampleEvent, people: [examplePerson] }
const repeated = {
  series: exampleSeries,
  eventIds: [first, second],
  people: [{ ...examplePerson, eventIds: [first, second] }]
}
/** What someone booked with another status, and the one they had before. */
const bookedAs = (status: BookingStatus, previousStatus: BookingStatus | null) => ({
  booking: { ...exampleBooking, status },
  events: [{ ...exampleBookingEvent, status, previousStatus }],
  people: [{ ...examplePerson, status }]
})
const waiting: SchedulingEventData["waitlist.joined"] = {
  booking: { ...exampleBooking, status: "waitlisted" },
  events: [{ ...exampleBookingEvent, status: "waitlisted", waitlistPosition: 1, answer: null }]
}
const invited: Pick<SchedulingEventData["attendee.answered"], "booking" | "events" | "people"> = {
  booking: { ...exampleBooking, status: "invited", isInvited: true, additionalFields: null },
  events: [{ ...exampleBookingEvent, status: "invited", answer: null }],
  people: [{ ...examplePerson, status: "invited", answer: null, additionalFields: null }]
}
const oneSeriesDate = { id: first, startTime: "2027-01-12T18:00:00.000Z", endTime: "2027-01-12T19:30:00.000Z" }

/** One for each message that says which organization it's about. */
export const examples = {
  "booking.requested": {
    booking: { ...exampleBooking, status: "pending", requestId: "request_example" },
    events: [{ ...exampleBookingEvent, status: "pending", answerBy: "2027-01-05T10:00:00.000Z" }],
    people: [{ ...examplePerson, status: "pending" }]
  },
  "booking.confirmed": { ...bookedAs("confirmed", null), fromWaitlist: false },
  "booking.declined": { ...bookedAs("declined", "pending"), reason: "I'm away that week.", endedBy: exampleByHost },
  "booking.cancelled": {
    ...bookedAs("cancelled", "confirmed"),
    reason: "Something came up.",
    endedBy: exampleAttendee
  },
  "booking.updated": { ...booked, changed: ["additionalFields"], reason: null },
  "booking.rescheduled": {
    ...booked,
    events: [{ ...exampleBookingEvent, ...moved, sequence: 1, ...before, previousEventId: exampleBookingEvent.id }],
    reason: null,
    rescheduledBy: exampleAttendee
  },
  "booking.rescheduleRequested": { ...booked, ...proposal },
  "waitlist.joined": waiting,
  "waitlist.offered": {
    booking: { ...waiting.booking, status: "offered" },
    events: [{ ...exampleBookingEvent, status: "offered", answerBy: "2027-01-10T12:00:00.000Z", answer: null }],
    answerBy: "2027-01-10T12:00:00.000Z"
  },
  "waitlist.expired": {
    booking: { ...waiting.booking, status: "cancelled" },
    events: [{ ...exampleBookingEvent, status: "cancelled", answer: null }],
    endedBy: { type: "system", userId: null, name: null, rule: "notConfirmed" }
  },
  "attendee.invited": { ...invited, comment: "It would be great to have you there." },
  "attendee.answered": {
    ...invited,
    events: invited.events.map((event) => ({ ...event, ...proposal })),
    people: invited.people.map((person) => ({ ...person, answer: proposal.answer })),
    ...proposal
  },
  "attendance.marked": { event: exampleEvent, attendees: [exampleGuest] },
  "event.created": { event: { ...exampleEvent, eventTypeId: null, booking: null }, people: [] },
  "event.updated": {
    ...planned,
    changed: ["location"],
    reason: null,
    previousLocation: "Studio 1",
    previousResourceIds: null,
    addedHosts: [],
    removedHosts: []
  },
  "event.rescheduled": {
    ...planned,
    event: { ...exampleEvent, ...moved, sequence: 1, ...before },
    reason: "The studio is closed on Monday.",
    rescheduledBy: exampleByHost
  },
  "event.cancelled": {
    event: { ...exampleEvent, status: "cancelled", endedBy: exampleByHost },
    people: [{ ...examplePerson, status: "cancelled", previousStatus: "confirmed" }],
    reason: null,
    endedBy: exampleByHost
  },
  "event.reminder": { ...planned, reminder: { recipient: "attendees", minutesBeforeEvent: 60 } },
  "series.created": { ...repeated, people: [] },
  "series.extended": { ...repeated, missingResources: [{ eventId: second, resourceId: "room_example" }] },
  "series.updated": {
    series: exampleSeries,
    people: repeated.people,
    events: [{ ...oneSeriesDate, changed: ["resourceIds"], resourceIds: ["room_example"], previousResourceIds: [] }],
    changed: ["resourceIds"],
    reason: null,
    previousLocation: null,
    previousResourceIds: [],
    addedHosts: [],
    removedHosts: []
  },
  "series.rescheduled": {
    series: exampleSeries,
    people: repeated.people,
    events: [
      {
        ...oneSeriesDate,
        previousStartTime: "2027-01-12T17:00:00.000Z",
        previousEndTime: "2027-01-12T18:30:00.000Z"
      }
    ],
    reason: null,
    rescheduledBy: exampleByHost
  },
  "series.cancelled": {
    series: { ...exampleSeries, status: "cancelled" },
    eventIds: repeated.eventIds,
    people: repeated.people.map((person) => ({ ...person, status: "cancelled", previousStatus: "confirmed" })),
    reason: "The kiln is broken.",
    endedBy: exampleByHost
  },
  "eventType.created": { eventType: exampleEventType },
  "eventType.updated": { eventType: exampleEventType, changed: ["durationMinutes"] }
} satisfies Partial<SchedulingEventData>
