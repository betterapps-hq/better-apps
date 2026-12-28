// Rows as the records an app gets: everything in them, for its rules, its hooks and its messages. What someone who asks
// can't see is taken out afterwards.
import {
  as,
  isPartOfIt,
  isWhole,
  partOfIt,
  requestIn,
  seatsIn,
  seatsLeft,
  type BookedEvent,
  type Directory,
  type LoadedBooking,
  type LoadedEvent,
  type LoadedSeries,
  type Placed
} from "./load.js"
import { asPicked, momentOfLocal } from "./localTime.js"
import { isStillOpen, whyNotCancel, whyNotReschedule, type Asking } from "./notice.js"
import type {
  Attendee,
  Booking,
  BookingEvent,
  BookingStatus,
  EndedBy,
  EventSeries,
  EventType,
  Host,
  ProposedTime,
  Resource,
  Schedule,
  ScheduledEvent,
  SharedSettings
} from "./records.js"
import type {
  AttendeeRow,
  BookingRow,
  ChangedBy,
  EventRow,
  EventSettings,
  EventTypeHostRow,
  EventTypeRow,
  ResourceRow,
  ScheduleRow,
  SeriesRow
} from "./schema.js"

const dateOrNull = (text: string | null) => (text === null ? null : new Date(text))

export const toResource = ({ id, orgId, scheduleId }: ResourceRow): Resource => ({
  id,
  orgId: orgId || null,
  scheduleId
})

export function toSchedule({ defaultKey, orgId, ...schedule }: ScheduleRow): Schedule {
  return { ...schedule, orgId: orgId || null, isDefault: defaultKey !== null }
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
  { id, orgId, title, scheduleId, settings, metadata, archivedAt, createdAt, updatedAt }: EventTypeRow,
  { hosts, resourceIds }: { hosts: readonly EventTypeHostRow[]; resourceIds: readonly string[] },
  directory: Directory
): EventType {
  return {
    id,
    orgId: orgId || null,
    title,
    scheduleId,
    resourceIds: [...resourceIds],
    ...settings,
    opensAt: dateOrNull(settings.opensAt),
    closesAt: dateOrNull(settings.closesAt),
    hosts: hosts.map((host) => ({
      ...toHost(directory, host.userId),
      scheduleId: host.scheduleId,
      isFixed: host.isFixed,
      group: host.group
    })),
    isArchived: archivedAt !== null,
    metadata,
    createdAt,
    updatedAt
  }
}

/** Who or what ended something, with their name. An attendee's is the one on their booking, when there's only one. */
export function toEndedBy(
  directory: Directory,
  booking: BookingRow | null,
  changedBy: ChangedBy,
  userId: string | null
): EndedBy
export function toEndedBy(
  directory: Directory,
  booking: BookingRow | null,
  changedBy: ChangedBy | null,
  userId: string | null
): EndedBy | null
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
  const known = (userId && users.get(userId)?.name) || null
  switch (changedBy) {
    case "attendee":
      return { ...nobody, type: changedBy, userId, name: booking ? booking.name : known }
    case "user":
      return { ...nobody, type: changedBy, userId, name: known }
    case "app":
      return { ...nobody, type: changedBy }
    default:
      return { ...nobody, type: "system", rule: changedBy }
  }
}

/** Whether something with this status waits for an answer until its `answerBy`. */
const canRunOut = (status: BookingStatus) => status === "pending" || status === "offered"

type HasPlace = Pick<BookedEvent, "event" | "place">

/** Whether someone has nothing any more because the whole event was cancelled. */
const isCalledOffFor = ({ event, place }: HasPlace) => event.status === "cancelled" && isPartOfIt(place)

/**
 * The status, the reason and who ended it of someone's place, which the whole event's counts for while they're in it.
 */
export function toPlaceStatus({ event, place }: HasPlace): Pick<AttendeeRow, "reason" | "endedBy" | "endedById"> & {
  status: BookingStatus
} {
  const isCalledOff = isCalledOffFor({ event, place })
  const { reason, endedBy, endedById } = isCalledOff ? event : place
  return {
    // Only a host's row is ever `replaced`.
    status: isCalledOff || place.status === "replaced" ? "cancelled" : place.status,
    reason,
    endedBy,
    endedById
  }
}

/** The time someone proposed instead, a host or someone who was invited. */
const toProposal = ({ proposedStartTime, proposedEndTime }: AttendeeRow): ProposedTime | null =>
  proposedStartTime && proposedEndTime ? { startTime: proposedStartTime, endTime: proposedEndTime } : null

function toRequest(hosts: readonly AttendeeRow[]): BookingEvent["rescheduleRequest"] {
  const row = requestIn(hosts)
  return row?.answer === "maybe" || row?.answer === "no"
    ? { answer: row.answer, comment: row.comment, proposedTime: toProposal(row) }
    : null
}

/** The settings that an event and a series show. What else an event keeps of its event type is for scheduling. */
const toShared = (settings: EventSettings): SharedSettings => ({
  capacity: settings.capacity,
  requiresConfirmation: settings.requiresConfirmation,
  confirmWithin: settings.confirmWithin,
  minimumBookingNotice: settings.minimumBookingNotice,
  minimumRescheduleNotice: settings.minimumRescheduleNotice,
  minimumCancellationNotice: settings.minimumCancellationNotice,
  disableRescheduling: settings.disableRescheduling,
  disableCancelling: settings.disableCancelling,
  opensAt: dateOrNull(settings.opensAt),
  closesAt: dateOrNull(settings.closesAt),
  reminders: settings.reminders,
  isPublic: settings.isPublic,
  isLocationPublic: settings.isLocationPublic,
  showAttendees: settings.showAttendees,
  hideHostEmail: settings.hideHostEmail
})

export function toSeries({ series, hostIds, resourceIds, crowd }: LoadedSeries, directory: Directory): EventSeries {
  const { orgId, startTime, timeZone, settings } = series
  return {
    id: series.id,
    orgId: orgId || null,
    eventTypeId: series.eventTypeId,
    status: series.status,
    title: series.title,
    description: series.description,
    location: settings.location,
    recurrence: series.recurrence,
    excludedDates: series.excludedDates ?? [],
    startTime: asPicked(momentOfLocal(startTime, timeZone), series.firstStartTime, timeZone),
    timeZone,
    durationMinutes: settings.durationMinutes,
    hosts: hostIds.map((userId) => toHost(directory, userId)),
    resourceIds: [...resourceIds],
    bookedAsWhole: series.bookedAsWhole,
    seatsLeft: crowd && (series.status === "cancelled" ? 0 : seatsIn(crowd, settings.capacity ?? crowd.most)),
    ...toShared(settings),
    waitlist: settings.waitlist,
    waitlisted: crowd && (series.status === "cancelled" ? 0 : crowd.waiting),
    firstStartTime: series.firstStartTime,
    lastStartTime: series.lastStartTime,
    metadata: series.metadata,
    createdAt: series.createdAt,
    updatedAt: series.updatedAt
  }
}

function toEventRecord(loaded: LoadedEvent, directory: Directory) {
  const { event, series, hosts, resourceIds, crowd } = loaded
  const { id, orgId, eventTypeId, title, description, startTime, endTime, timeZone, settings, metadata } = event
  return {
    id,
    orgId: orgId || null,
    eventTypeId,
    seriesId: event.seriesId,
    title,
    description,
    location: settings.location,
    startTime,
    endTime,
    originalStartTime: event.originalStartTime,
    timeZone,
    hosts: hosts.flatMap(({ userId }) => (userId === null ? [] : [toHost(directory, userId)])),
    resourceIds: [...resourceIds],
    bookedAsWhole: series?.series.bookedAsWhole ?? false,
    coming: event.status === "cancelled" ? 0 : crowd.coming,
    seatsLeft: seatsLeft(loaded),
    ...toShared(settings),
    waitlist: settings.waitlist,
    waitlisted: event.status === "cancelled" ? 0 : crowd.waiting,
    sequence: event.lastNumber,
    metadata,
    createdAt: event.createdAt,
    updatedAt: event.updatedAt
  }
}

export function toEvent(loaded: LoadedEvent, directory: Directory): ScheduledEvent {
  const { event, maker } = loaded
  return {
    ...toEventRecord(loaded, directory),
    status: event.status,
    reason: event.reason,
    endedBy: toEndedBy(directory, maker?.booking ?? null, event.endedBy, event.endedById),
    booking:
      maker && toBooking({ booking: maker.booking, events: [as(loaded, maker)], invitationComment: null }, directory)
  }
}

/** Whether something is still open on a date: the event is on, or its host asks for another time. */
const isOpenIn = (loaded: BookedEvent) =>
  isStillOpen(loaded) && (loaded.event.status === "scheduled" || requestIn(loaded.hosts) !== null)

/** What can still be changed about someone's place. In a series as a whole, a date can't be moved or given up. */
export function toRights(loaded: BookedEvent, asking: Asking): Pick<BookingEvent, "canReschedule" | "canCancel"> {
  const isOpen = isOpenIn(loaded) && !isWhole(loaded.booking)
  return {
    canReschedule: isOpen && whyNotReschedule(loaded, asking) === null,
    canCancel: isOpen && whyNotCancel(loaded, asking) === null
  }
}

/** One of a booking's events. What can still be changed is for whoever booked, unless a host asks. */
export function toBookingEvent(
  loaded: BookedEvent,
  directory: Directory,
  { now, isStaff = false }: { now: Date; isStaff?: boolean }
): BookingEvent {
  const { hosts, place, booking, maker } = loaded
  const { status, reason, endedBy, endedById } = toPlaceStatus(loaded)
  const endedWith = isCalledOffFor(loaded) ? (maker?.booking ?? null) : booking
  return {
    ...toEventRecord(loaded, directory),
    status,
    waitlistPosition: status === "waitlisted" ? loaded.ahead + 1 : null,
    answerBy: canRunOut(status) ? place.answerBy : null,
    reason,
    endedBy: toEndedBy(directory, endedWith, endedBy, endedById),
    answer: place.answer,
    comment: place.comment,
    proposedTime: toProposal(place),
    attended: place.attended,
    rescheduleRequest: isOpenIn(loaded) && !booking.isInvited ? toRequest(hosts) : null,
    ...toRights(loaded, { now, isStaff })
  }
}

/** The status a booking has when its dates have several: the first of these that one of them has. */
const inOrder: readonly BookingStatus[] = [...partOfIt, "declined", "cancelled"]
export const firstStatus = (statuses: readonly BookingStatus[]): BookingStatus =>
  inOrder.find((status) => statuses.includes(status)) ?? "cancelled"

type InSeries = Pick<LoadedBooking, "booking" | "events">

/** Whether someone would be in a series, if it weren't cancelled. */
const isCalledOffWith = (series: Pick<SeriesRow, "status"> | undefined, booking: BookingRow) =>
  series?.status === "cancelled" && isPartOfIt(booking)

function statusIn(series: SeriesRow | undefined, booking: BookingRow): BookingStatus {
  const { status } = booking
  return isCalledOffWith(series, booking) || status === "replaced" || status === null ? "cancelled" : status
}

/** The status of a booking of a series as a whole. */
export const statusInSeries = ({ booking, events }: InSeries): BookingStatus =>
  statusIn(events[0]?.series?.series, booking)

/**
 * What someone has in a series as a whole. A series that was cancelled leaves its bookings as they are, so it can come
 * back with the same people. They say `cancelled` until then, with why its last date ended.
 */
function toWholeStatus(loaded: InSeries, directory: Directory) {
  const { booking, events } = loaded
  const { status, requestId, answerBy } = booking
  const cancelled = events
    .map(({ event }) => event)
    .filter((event) => event.status === "cancelled")
    .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
  const isCalledOff = isCalledOffWith(events[0]?.series?.series, booking)
  const { reason, endedBy, endedById } = isCalledOff ? (cancelled[0] ?? booking) : booking
  return {
    status: statusInSeries(loaded),
    waitlistPosition: !isCalledOff && status === "waitlisted" ? (events[0]?.ahead ?? 0) + 1 : null,
    requestId: !isCalledOff && status === "pending" ? requestId : null,
    answerBy: isCalledOff ? null : answerBy,
    reason,
    endedBy: toEndedBy(directory, isCalledOff ? null : booking, endedBy, endedById)
  } satisfies Partial<Booking>
}

export function toBooking(loaded: LoadedBooking, directory: Directory): Booking {
  const { booking, events, invitationComment, leftOut = [] } = loaded
  const { id, userId, name, email, timeZone, isInvited, additionalFields, createdAt } = booking
  const dates = [...events.map((event) => ({ ...event.place, status: toPlaceStatus(event).status })), ...leftOut]
  const updated = [booking.updatedAt, ...dates.map(({ updatedAt }) => updatedAt)]
  const has = isWhole(booking)
    ? toWholeStatus(loaded, directory)
    : {
        status: firstStatus(dates.map(({ status }) => status)),
        waitlistPosition: null,
        requestId: dates.find(({ status }) => status === "pending")?.requestId ?? null,
        answerBy: null,
        reason: null,
        endedBy: null
      }
  return {
    id,
    orgId: events[0]?.event.orgId || null,
    ...has,
    userId,
    name,
    email,
    timeZone,
    isInvited,
    invitationComment,
    additionalFields,
    createdAt,
    updatedAt: new Date(Math.max(...updated.map((date) => date.getTime())))
  }
}

const toPerson = ({ id, name, userId, email, timeZone, isInvited, additionalFields }: BookingRow) => ({
  name,
  bookingId: id,
  userId,
  email,
  timeZone,
  isInvited,
  additionalFields
})

/** What someone said about a date. */
const toAnswer = (place: AttendeeRow) => ({
  answer: place.answer,
  comment: place.comment,
  proposedTime: toProposal(place),
  answeredBefore: place.answer !== null && place.answeredAt === null
})

/** Someone in an event, as its hosts and managers see them. `ahead` is how many people are waiting before them. */
export function toAttendee(event: EventRow, { place, booking }: Placed, ahead: number): Attendee {
  const { status } = toPlaceStatus({ event, place })
  return {
    ...toPerson(booking),
    ...toAnswer(place),
    id: place.id,
    status,
    waitlistPosition: status === "waitlisted" ? ahead + 1 : null,
    answerBy: canRunOut(status) ? place.answerBy : null,
    attended: place.attended
  }
}

/** Someone in a series as a whole, with what they said about one of its dates. */
export function toMember(
  series: SeriesRow,
  booking: BookingRow,
  place: AttendeeRow | undefined,
  ahead: number
): Attendee {
  const status = statusIn(series, booking)
  const said = { answer: null, comment: null, proposedTime: null, answeredBefore: false }
  return {
    ...toPerson(booking),
    ...(place ? toAnswer(place) : said),
    id: booking.id,
    status,
    waitlistPosition: status === "waitlisted" ? ahead + 1 : null,
    answerBy: canRunOut(status) ? booking.answerBy : null,
    attended: null
  }
}
