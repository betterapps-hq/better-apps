import type { IdentityUser } from "better-apps"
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
  /** Whether nobody answered a request in time and that isn't saved yet. The rows here say so already. */
  ranOut: boolean
}

/** A booking with its events, the soonest first. */
export type LoadedBooking = { booking: BookingRow; events: BookedEvent[] }

export type BookedEvent = LoadedEvent & { place: AttendeeRow; booking: BookingRow }

export const isBooked = (loaded: LoadedEvent): loaded is BookedEvent => loaded.place !== null && loaded.booking !== null

/** Whether someone has a place, or asked for one that a host still has to confirm. */
export const isIn = ({ status }: Pick<AttendeeRow, "status">): boolean => status === "confirmed" || status === "pending"

/** Whether a request's time is up. From then on it's over for whoever looks, also before its timer has run. */
export const hasRunOut = ({ answerBy }: Pick<AttendeeRow, "answerBy">, now: Date): boolean =>
  answerBy !== null && answerBy <= now

/** Shows a request that ran out as declined, and its call as cancelled. */
function endIfRunOut(loaded: LoadedEvent, now: Date): void {
  const { event, place } = loaded
  if (place?.status !== "pending" || !hasRunOut(place, now)) {
    return
  }
  const ending = { reason: null, endedBy: "noAnswer", endedById: null } as const
  Object.assign(event, { status: "cancelled", ...ending } satisfies Partial<EventRow>)
  Object.assign(place, { status: "declined", answerBy: null, ...ending } satisfies Partial<AttendeeRow>)
  loaded.ranOut = true
}

type Reader = Pick<Engine, "db" | "now">

/** Who hosts an event, always in the same order. Someone who was taken off isn't one of them. */
export const hostsIn = (rows: readonly AttendeeRow[]): AttendeeRow[] =>
  rows
    .filter(({ role, status }) => role === "host" && status === "confirmed")
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || ((a.userId ?? "") < (b.userId ?? "") ? -1 : 1))

/** Loads who's in some events, in the same order. */
export async function loadAround({ db, now }: Reader, events: readonly EventRow[]): Promise<LoadedEvent[]> {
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
    const booking = bookings.get(place?.bookingId ?? "") ?? null
    const loaded = { event, hosts: hostsIn(here), place, booking, ranOut: false }
    endIfRunOut(loaded, now)
    return loaded
  })
}

export async function loadEvent(reader: Reader, eventId: string): Promise<LoadedEvent | null> {
  const event = await findById<EventRow>(reader.db, eventModel, eventId)
  const [loaded] = event ? await loadAround(reader, [event]) : []
  return loaded ?? null
}

const byStart = (a: LoadedEvent, b: LoadedEvent) => a.event.startTime.getTime() - b.event.startTime.getTime()

/**
 * Loads some bookings, in as many queries as for one. Who's in an event is read after the event, whose number says which
 * change came last. So a change that goes by these rows is refused when another one landed in between.
 */
export async function loadBookings({ db, now }: Reader, bookingIds: readonly string[]): Promise<LoadedBooking[]> {
  const [bookings, places] = await Promise.all([
    findIn<BookingRow>(db, bookingModel, "id", bookingIds),
    findIn<Pick<AttendeeRow, "eventId">>(db, attendeeModel, "bookingId", bookingIds, [], ["eventId"])
  ])
  const events = await findIn<EventRow>(db, eventModel, "id", places.map(({ eventId }) => eventId).filter(isPresent))
  const rows = await findIn<AttendeeRow>(
    db,
    attendeeModel,
    "eventId",
    events.map(({ id }) => id)
  )
  return bookings.map((booking) => {
    const dates = events.flatMap((event): BookedEvent[] => {
      const here = rows.filter(({ eventId }) => eventId === event.id)
      const place = here.find(({ bookingId }) => bookingId === booking.id)
      return place ? [{ event, hosts: hostsIn(here), place, booking, ranOut: false }] : []
    })
    for (const date of dates) {
      endIfRunOut(date, now)
    }
    return { booking, events: dates.sort(byStart) }
  })
}

export async function loadBooking(reader: Reader, bookingId: string): Promise<LoadedBooking | null> {
  const [loaded] = await loadBookings(reader, [bookingId])
  return loaded ?? null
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
