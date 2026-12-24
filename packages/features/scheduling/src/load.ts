import type { DatabaseAdapter, IdentityUser } from "better-apps"
import { findById, findIn, isPresent, unique, type Engine } from "./engine.js"
import {
  attendeeModel,
  bookingModel,
  eventModel,
  scheduleModel,
  type AttendeeRow,
  type BookingRow,
  type EventRow,
  type ScheduleRow
} from "./schema.js"

/** An event with its hosts, and the booking that made it. */
export type LoadedEvent = {
  event: EventRow
  hosts: AttendeeRow[]
  /** The place of whoever booked it. */
  place: AttendeeRow | null
  booking: BookingRow | null
}

/** A booking with its events, the soonest first. */
export type LoadedBooking = { booking: BookingRow; events: BookedEvent[] }

export type BookedEvent = LoadedEvent & { place: AttendeeRow; booking: BookingRow }

export const isBooked = (loaded: LoadedEvent): loaded is BookedEvent => loaded.place !== null && loaded.booking !== null

/** Who hosts an event, always in the same order. Someone who was taken off isn't one of them. */
export const hostsIn = (rows: readonly AttendeeRow[]): AttendeeRow[] =>
  rows
    .filter(({ role, status }) => role === "host" && status === "confirmed")
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || ((a.userId ?? "") < (b.userId ?? "") ? -1 : 1))

/** Loads who's in some events, in the same order. */
export async function loadAround(db: DatabaseAdapter, events: readonly EventRow[]): Promise<LoadedEvent[]> {
  const rows = await findIn<AttendeeRow>(
    db,
    attendeeModel,
    "eventId",
    events.map(({ id }) => id)
  )
  const bookings = new Map(
    (await findIn<BookingRow>(db, bookingModel, "id", rows.map(({ bookingId }) => bookingId).filter(isPresent))).map(
      (booking) => [booking.id, booking]
    )
  )
  const byEvent = new Map(events.map(({ id }): [string, AttendeeRow[]] => [id, []]))
  for (const row of rows) {
    byEvent.get(row.eventId ?? "")?.push(row)
  }
  return events.map((event) => {
    const here = byEvent.get(event.id) ?? []
    const place = here.find(({ bookingId }) => bookingId !== null) ?? null
    return {
      event,
      hosts: hostsIn(here),
      place,
      booking: bookings.get(place?.bookingId ?? "") ?? null
    }
  })
}

export async function loadEvent(db: DatabaseAdapter, eventId: string): Promise<LoadedEvent | null> {
  const event = await findById<EventRow>(db, eventModel, eventId)
  const [loaded] = event ? await loadAround(db, [event]) : []
  return loaded ?? null
}

const byStart = (a: LoadedEvent, b: LoadedEvent) => a.event.startTime.getTime() - b.event.startTime.getTime()

/**
 * Loads a booking. Who's in an event is read after the event, whose number says which change came last. So a change that
 * goes by these rows is refused when another one landed in between.
 */
export async function loadBooking(db: DatabaseAdapter, bookingId: string): Promise<LoadedBooking | null> {
  const [booking, places] = await Promise.all([
    findById<BookingRow>(db, bookingModel, bookingId),
    db.findMany<Pick<AttendeeRow, "eventId">>({
      model: attendeeModel,
      where: [{ field: "bookingId", value: bookingId }],
      select: ["eventId"]
    })
  ])
  if (!booking) {
    return null
  }
  const events = await findIn<EventRow>(db, eventModel, "id", places.map(({ eventId }) => eventId).filter(isPresent))
  const rows = await findIn<AttendeeRow>(
    db,
    attendeeModel,
    "eventId",
    events.map(({ id }) => id)
  )
  const loaded = events.flatMap((event): BookedEvent[] => {
    const here = rows.filter(({ eventId }) => eventId === event.id)
    const place = here.find((row) => row.bookingId === booking.id)
    return place ? [{ event, hosts: hostsIn(here), place, booking }] : []
  })
  return { booking, events: loaded.sort(byStart) }
}

/** The host who needs another time, while nobody has answered. Their row has what they said. */
export function requestIn(hosts: readonly AttendeeRow[]): AttendeeRow | null {
  return hosts.find(({ answer }) => answer === "maybe" || answer === "no") ?? null
}

/** The names, pictures and addresses of people, and their time zones. */
export type Directory = { users: Map<string, IdentityUser>; schedules: Map<string, ScheduleRow> }

/** Looks people up, all at once. Someone without a default schedule has no time zone. */
export async function readDirectory({ db, identity }: Engine, userIds: Iterable<string | null>): Promise<Directory> {
  const ids = unique(userIds).filter(isPresent)
  if (ids.length === 0) {
    return { users: new Map(), schedules: new Map() }
  }
  const [users, schedules] = await Promise.all([
    identity.getUsers ? identity.getUsers(ids) : [],
    findIn<ScheduleRow>(db, scheduleModel, "defaultKey", ids)
  ])
  return {
    users: new Map(users.map((user) => [user.id, user])),
    schedules: new Map(schedules.map((schedule) => [schedule.userId, schedule]))
  }
}

/** Everyone that some events name. */
export function peopleIn(events: readonly LoadedEvent[]): (string | null)[] {
  return events.flatMap(({ event, hosts, place }) => [
    ...hosts.map(({ userId }) => userId),
    event.endedById,
    place?.endedById ?? null
  ])
}
