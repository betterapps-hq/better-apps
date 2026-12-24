// Rows as the records an app gets: everything in them, for its rules, its hooks and its messages. What someone who asks
// can't see is taken out afterwards.
import { requestIn, type BookedEvent, type Directory, type LoadedBooking, type LoadedEvent } from "./load.js"
import { whyNotCancel, whyNotReschedule } from "./notice.js"
import type {
  Booking,
  BookingEvent,
  BookingStatus,
  EndedBy,
  EventType,
  Host,
  Schedule,
  ScheduledEvent
} from "./records.js"
import type { AttendeeRow, BookingRow, ChangedBy, EventTypeHostRow, EventTypeRow, ScheduleRow } from "./schema.js"

const dateOrNull = (text: string | null) => (text === null ? null : new Date(text))

export function toSchedule({ defaultKey, ...schedule }: ScheduleRow): Schedule {
  return { ...schedule, isDefault: defaultKey !== null }
}

export function toHost({ users, schedules }: Directory, userId: string): Host {
  const user = users.get(userId)
  return {
    userId,
    name: user?.name ?? null,
    image: user?.image ?? null,
    email: user?.email ?? null,
    timeZone: schedules.get(userId)?.timeZone ?? null
  }
}

export function toEventType(
  { id, orgId, title, settings, data, archivedAt, createdAt, updatedAt }: EventTypeRow,
  hosts: readonly EventTypeHostRow[],
  directory: Directory
): EventType {
  return {
    id,
    orgId: orgId || null,
    title,
    ...settings,
    opensAt: dateOrNull(settings.opensAt),
    closesAt: dateOrNull(settings.closesAt),
    hosts: hosts.map(({ userId, scheduleId, isFixed, group }) => ({
      ...toHost(directory, userId),
      scheduleId,
      isFixed,
      group
    })),
    isArchived: archivedAt !== null,
    data,
    createdAt,
    updatedAt
  }
}

/** Who or what ended something, with their name. An attendee's is the one on their booking. */
export function toEndedBy(
  { users }: Directory,
  booking: BookingRow | null,
  changedBy: ChangedBy | null,
  userId: string | null
): EndedBy | null {
  if (changedBy === null) {
    return null
  }
  const nobody = { userId: null, name: null, rule: null }
  switch (changedBy) {
    case "attendee":
      return { ...nobody, type: changedBy, userId, name: booking?.name ?? null }
    case "user":
      return { ...nobody, type: changedBy, userId, name: (userId && users.get(userId)?.name) || null }
    case "app":
      return { ...nobody, type: changedBy }
    default:
      return { ...nobody, type: "system", rule: changedBy }
  }
}

/** The status, the reason and who ended it of someone's place, which the whole event's counts for while they're in it. */
export function toPlaceStatus({ event, place }: BookedEvent): Pick<AttendeeRow, "reason" | "endedBy" | "endedById"> & {
  status: BookingStatus
} {
  const { reason, endedBy, endedById } = place.status === "confirmed" && event.status === "cancelled" ? event : place
  return {
    status: event.status === "scheduled" && place.status === "confirmed" ? "confirmed" : "cancelled",
    reason,
    endedBy,
    endedById
  }
}

function toRequest(hosts: readonly AttendeeRow[]): BookingEvent["rescheduleRequest"] {
  const row = requestIn(hosts)
  if (!row || (row.answer !== "maybe" && row.answer !== "no")) {
    return null
  }
  const { answer, comment, proposedStartTime, proposedEndTime } = row
  return {
    answer,
    comment,
    proposedTime:
      proposedStartTime && proposedEndTime ? { startTime: proposedStartTime, endTime: proposedEndTime } : null
  }
}

function toEventRecord({ event, hosts }: LoadedEvent, directory: Directory) {
  const { id, orgId, eventTypeId, title, description, startTime, endTime, timeZone, settings, data } = event
  const {
    location,
    minimumRescheduleNotice,
    minimumCancellationNotice,
    disableRescheduling,
    disableCancelling,
    reminders,
    hideHostEmail
  } = settings
  return {
    id,
    orgId: orgId || null,
    eventTypeId,
    title,
    description,
    location,
    startTime,
    endTime,
    timeZone,
    hosts: hosts.flatMap(({ userId }) => (userId === null ? [] : [toHost(directory, userId)])),
    minimumRescheduleNotice,
    minimumCancellationNotice,
    disableRescheduling,
    disableCancelling,
    reminders,
    hideHostEmail,
    sequence: event.lastNumber,
    data,
    createdAt: event.createdAt,
    updatedAt: event.updatedAt
  }
}

export function toEvent(loaded: LoadedEvent, directory: Directory): ScheduledEvent {
  const { event, place, booking } = loaded
  return {
    ...toEventRecord(loaded, directory),
    status: event.status,
    reason: event.reason,
    endedBy: toEndedBy(directory, booking, event.endedBy, event.endedById),
    booking: booking && place ? toBooking({ booking, events: [{ ...loaded, booking, place }] }) : null
  }
}

/** One of a booking's events. What can still be changed is for whoever booked, unless a host asks. */
export function toBookingEvent(
  loaded: BookedEvent,
  directory: Directory,
  { now, isStaff = false }: { now: Date; isStaff?: boolean }
): BookingEvent {
  const { event, hosts, place, booking } = loaded
  const { status, reason, endedBy, endedById } = toPlaceStatus(loaded)
  const isOpen = event.status === "scheduled" || requestIn(hosts) !== null
  return {
    ...toEventRecord(loaded, directory),
    status,
    reason,
    endedBy: toEndedBy(directory, booking, endedBy, endedById),
    answer: place.answer,
    comment: place.comment,
    rescheduleRequest: place.status === "confirmed" ? toRequest(hosts) : null,
    canReschedule: isOpen && whyNotReschedule(loaded, { now, isStaff }) === null,
    canCancel: isOpen && place.status === "confirmed" && whyNotCancel(loaded, { now, isStaff }) === null
  }
}

export function toBooking({ booking, events }: LoadedBooking): Booking {
  const { id, userId, name, email, timeZone, additionalFields, createdAt } = booking
  const updated = [booking.updatedAt, ...events.map(({ place }) => place.updatedAt)]
  return {
    id,
    orgId: events[0]?.event.orgId || null,
    status: events.some((event) => toPlaceStatus(event).status === "confirmed") ? "confirmed" : "cancelled",
    userId,
    name,
    email,
    timeZone,
    additionalFields,
    createdAt,
    updatedAt: new Date(Math.max(...updated.map((date) => date.getTime())))
  }
}
