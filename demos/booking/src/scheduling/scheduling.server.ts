// The stand-in's rules for booking, moving and cancelling. `@better-apps/scheduling` brings all of this, with checks in
// the database that keep two people from taking the same time in the same instant, which the stand-in doesn't have.
import { waitUntil } from "void"
import { addDays, addMinutes, at, dateOf, formatLongDate, formatTime, formatTimes, timeOf } from "../lib/dates"
import { RefusedError } from "../lib/outcome"
import { nounOf } from "../lib/words"
import { findItem, isOn, peopleOn, seatsLeftOn, upcomingDates, waitingOn, type Seat } from "./bookings"
import { localNow } from "./clock.server"
import { emailGuest, type GuestEmail } from "./email.server"
import { findOpenTimes } from "./openTimes"
import { loadStudio, saveRecords } from "./store.server"
import type { BookedDate, Booking, ClassDate, ClassSeries, EventType, LinkBookings, Studio } from "./types"

/** Who's booking. */
export interface Guest {
  name: string
  email: string
  answer: string | null
  userIds: string[]
}

const newId = () => crypto.randomUUID()
const when = ({ start, end }: Pick<BookedDate, "start" | "end">) =>
  `${formatLongDate(start)}, ${formatTimes(start, end)}`

/** Emails guests after the response, one after another. */
function emailLater(orgId: string, emails: readonly { booking: Booking; email: GuestEmail }[]): void {
  waitUntil(
    (async () => {
      for (const { booking, email } of emails) {
        await emailGuest(orgId, booking, email).catch((error: unknown) => console.error(error))
      }
    })()
  )
}

export function requireBooking({ bookings }: Studio, id: string): Booking {
  const found = bookings.find((booking) => booking.id === id)
  if (!found) {
    throw new RefusedError("This booking isn’t there anymore.")
  }
  return found
}

export function requireEventType(studio: Studio, id: string): EventType {
  const item = findItem(studio, id)
  if (item?.kind !== "eventType") {
    throw new RefusedError("This isn’t bookable anymore.")
  }
  return item
}

export function requireClass(studio: Studio, id: string): ClassSeries {
  const item = findItem(studio, id)
  if (item?.kind !== "class") {
    throw new RefusedError("This class isn’t there anymore.")
  }
  return item
}

export interface AppointmentInput {
  eventTypeId: string
  start: string
  /** How many weeks in a row. */
  occurrences: number
  guest: Guest
  /** The short link's code that brought them. */
  via?: string | undefined
}

/** Books an appointment, or the same time for several weeks. The host is whoever is free and has their turn. */
export async function bookAppointment(orgId: string, input: AppointmentInput): Promise<Booking> {
  const studio = await loadStudio(orgId)
  const eventType = requireEventType(studio, input.eventTypeId)
  const occurrences = Math.max(1, Math.min(input.occurrences, eventType.maxOccurrences))
  const date = dateOf(input.start)
  const [day] = findOpenTimes(studio, eventType, { from: date, to: date, now: localNow(), occurrences })
  const open = day?.times.find(({ start }) => start === input.start)
  if (!open) {
    throw new RefusedError("That time was just taken. Pick another one.")
  }
  const status = eventType.requiresConfirmation ? "pending" : "confirmed"
  const booking: Booking = {
    kind: "booking",
    id: newId(),
    itemId: eventType.id,
    ...input.guest,
    hostIds: open.hostIds,
    dates: Array.from({ length: occurrences }, (_, week) => {
      const start = at(addDays(date, week * 7), timeOf(input.start))
      return newDate(newId(), start, addMinutes(start, eventType.durationMinutes), status)
    })
  }
  await saveRecords(orgId, [booking, ...countBooking(orgId, studio, input.via)])
  emailLater(orgId, [
    {
      booking,
      email: {
        subject: status === "pending" ? `You asked for: ${eventType.title}` : `You’re booked: ${eventType.title}`,
        lines: [
          booking.dates.map(when).join("\n"),
          status === "pending" ? "We’ll email you once it’s confirmed." : eventType.location
        ]
      }
    }
  ])
  return booking
}

const newDate = (id: string, start: string, end: string, status: BookedDate["status"]): BookedDate => ({
  id,
  start,
  end,
  status,
  attended: null,
  reason: null,
  waitingSince: status === "waitlisted" ? localNow() : null,
  moveRequest: null
})

/** Counts a booking for the short link that brought it. */
function countBooking(orgId: string, { linkBookings }: Studio, via: string | undefined): LinkBookings[] {
  if (!via) {
    return []
  }
  const code = via.toLowerCase()
  const counted = linkBookings.find((entry) => entry.code === code)
  return [{ kind: "linkBookings", id: `${orgId}:${code}`, code, bookings: (counted?.bookings ?? 0) + 1 }]
}

export interface SignUpInput {
  classId: string
  /** The dates they picked. A class booked as a whole takes them all. */
  dateIds: string[]
  guest: Guest
  via?: string | undefined
}

/** Signs someone up for a class. Dates that are full put them on the waitlist, when the class has one. */
export async function signUp(orgId: string, input: SignUpInput): Promise<Booking> {
  const studio = await loadStudio(orgId)
  const series = requireClass(studio, input.classId)
  const open = upcomingDates(series, localNow())
  const chosen = series.bookedAsWhole ? open : open.filter(({ id }) => input.dateIds.includes(id))
  if (!chosen.length) {
    throw new RefusedError(series.bookedAsWhole ? "This class is over." : "Pick at least one date.")
  }
  const email = input.guest.email.toLowerCase()
  const mine = studio.bookings.filter((entry) => entry.itemId === series.id && entry.email.toLowerCase() === email)
  const taken = new Set(
    mine.flatMap(({ dates }) => dates.filter((date) => isOn(date) || date.waitingSince)).map(({ id }) => id)
  )
  const fresh = chosen.filter(({ id }) => !taken.has(id))
  if (!fresh.length) {
    throw new RefusedError(`${input.guest.email} is already signed up.`)
  }
  const isFull = (id: string) => seatsLeftOn(studio, series, id) === 0
  // A place in a whole class is a seat on every date, so one full date makes the class full.
  const allFull = series.bookedAsWhole && fresh.some(({ id }) => isFull(id))
  const dates = fresh.map(({ id, start, end }) =>
    newDate(id, start, end, allFull || isFull(id) ? "waitlisted" : "confirmed")
  )
  if (!series.hasWaitlist && dates.some(({ status }) => status === "waitlisted")) {
    throw new RefusedError("The last seat was just taken.")
  }
  const booking: Booking = {
    kind: "booking",
    id: newId(),
    itemId: series.id,
    ...input.guest,
    hostIds: [series.hostId],
    dates
  }
  await saveRecords(orgId, [booking, ...countBooking(orgId, studio, input.via)])
  const waiting = dates.filter(({ status }) => status === "waitlisted")
  emailLater(orgId, [
    {
      booking,
      email: {
        subject: `${waiting.length === dates.length ? "You’re on the waitlist" : "You’re signed up"}: ${series.title}`,
        lines: [
          dates.map((date) => `${when(date)}${date.status === "waitlisted" ? " (waitlist)" : ""}`).join("\n"),
          series.location
        ]
      }
    }
  ])
  return booking
}

/** Changes some of a booking's dates, saves it, and says which changed. */
async function changeDates(
  orgId: string,
  booking: Booking,
  dateIds: readonly string[],
  change: (date: BookedDate) => BookedDate
): Promise<BookedDate[]> {
  const changed = booking.dates.filter(({ id }) => dateIds.includes(id)).map(change)
  const byId = new Map(changed.map((date) => [date.id, date]))
  await saveRecords(orgId, [{ ...booking, dates: booking.dates.map((date) => byId.get(date.id) ?? date) }])
  return changed
}

/** Answers a request: every date still waiting for one is confirmed or declined. */
export async function answerRequest(orgId: string, bookingId: string, accept: boolean): Promise<void> {
  const studio = await loadStudio(orgId)
  const booking = requireBooking(studio, bookingId)
  const waiting = booking.dates.filter(({ status }) => status === "pending").map(({ id }) => id)
  if (!waiting.length) {
    throw new RefusedError("Someone already answered this request.")
  }
  const title = findItem(studio, booking.itemId)?.title ?? "Your booking"
  const changed = await changeDates(orgId, booking, waiting, (date) => ({
    ...date,
    status: accept ? "confirmed" : "declined"
  }))
  emailLater(orgId, [
    {
      booking,
      email: accept
        ? { subject: `You’re booked: ${title}`, lines: [changed.map(when).join("\n")] }
        : { subject: `Not confirmed: ${title}`, lines: ["We can’t make this time. Pick another one that suits you."] }
    }
  ])
}

export interface CancelInput {
  bookingId: string
  dateIds: string[]
  by: "host" | "guest"
  reason?: string | undefined
}

/** Cancels dates of a booking. Only a host's cancellation emails the guest, who knows about their own. */
export async function cancelDates(orgId: string, { bookingId, dateIds, by, reason }: CancelInput): Promise<void> {
  const studio = await loadStudio(orgId)
  const booking = requireBooking(studio, bookingId)
  const now = localNow()
  const ids = booking.dates
    .filter((date) => dateIds.includes(date.id) && date.end > now && (isOn(date) || date.status === "waitlisted"))
    .map(({ id }) => id)
  if (!ids.length) {
    throw new RefusedError("These dates are over or cancelled already.")
  }
  const changed = await changeDates(orgId, booking, ids, (date) => ({
    ...date,
    status: "cancelled",
    reason: reason?.trim() || null,
    waitingSince: null,
    moveRequest: null
  }))
  await fillSeats(orgId, booking.itemId, ids)
  if (by === "host") {
    emailLater(orgId, [{ booking, email: cancelledEmail(studio, booking, changed, reason) }])
  }
}

function cancelledEmail(
  studio: Studio,
  { itemId }: Booking,
  dates: readonly BookedDate[],
  reason: string | undefined
): GuestEmail {
  const title = findItem(studio, itemId)?.title ?? "Your booking"
  return { subject: `Cancelled: ${title}`, lines: [dates.map(when).join("\n"), ...(reason?.trim() ? [reason] : [])] }
}

/** Gives seats that opened up in a class to whoever waited longest, on dates that haven't started. */
export async function fillSeats(orgId: string, itemId: string, dateIds: readonly string[]): Promise<void> {
  const studio = await loadStudio(orgId)
  const item = findItem(studio, itemId)
  if (item?.kind !== "class") {
    return
  }
  const now = localNow()
  const open = upcomingDates(item, now).map(({ id }) => id)
  if (item.bookedAsWhole) {
    // A place in the class takes a free seat on every date someone still waits for.
    const free = new Map(open.map((id) => [id, seatsLeftOn(studio, item, id)]))
    const waiting = Map.groupBy(waitingOn(studio, item.id, ...open), ({ booking }) => booking.id)
    for (const [bookingId, seats] of waiting) {
      if (seats.every(({ date }) => free.get(date.id))) {
        await giveSeat(orgId, { classId: item.id, bookingId })
        for (const { date } of seats) {
          free.set(date.id, (free.get(date.id) ?? 0) - 1)
        }
      }
    }
    return
  }
  for (const dateId of dateIds.filter((id) => open.includes(id))) {
    for (const { booking } of waitingOn(studio, item.id, dateId).slice(0, seatsLeftOn(studio, item, dateId))) {
      await giveSeat(orgId, { classId: item.id, bookingId: booking.id, dateId })
    }
  }
}

export interface GiveSeatInput {
  classId: string
  bookingId: string
  /** The date to give it on. A class booked as a whole gives one on every date they're waiting for that's left. */
  dateId?: string
}

/** Moves someone from a class's waitlist to a seat, even past the class's size when a host says so. */
export async function giveSeat(orgId: string, { classId, bookingId, dateId }: GiveSeatInput): Promise<void> {
  const studio = await loadStudio(orgId)
  const series = requireClass(studio, classId)
  const now = localNow()
  const booking = studio.bookings.find(({ id, itemId }) => id === bookingId && itemId === classId)
  const waiting = booking?.dates.filter(
    ({ id, status, start }) => status === "waitlisted" && (id === dateId || (series.bookedAsWhole && start > now))
  )
  if (!booking || !waiting?.length) {
    throw new RefusedError("They aren’t on the waitlist anymore.")
  }
  const ids = waiting.map(({ id }) => id)
  const changed = await changeDates(orgId, booking, ids, (date) => ({
    ...date,
    status: "confirmed",
    waitingSince: null
  }))
  const lines = [changed.map(when).join("\n")]
  emailLater(orgId, [{ booking, email: { subject: `You have a seat: ${series.title}`, lines } }])
}

export interface WalkInInput {
  classId: string
  dateId: string
  person: Pick<Guest, "name" | "email">
}

/** Checks in someone who walked in to one date of a class, even when it's full. */
export async function addWalkIn(orgId: string, { classId, dateId, person }: WalkInInput): Promise<void> {
  const studio = await loadStudio(orgId)
  const series = requireClass(studio, classId)
  const date = series.dates.find(({ id }) => id === dateId)
  if (!date || date.isCancelled) {
    throw new RefusedError("This date is cancelled.")
  }
  const isThem = ({ booking }: Seat) => booking.email.toLowerCase() === person.email.toLowerCase()
  if (peopleOn(studio, classId, dateId).some(isThem)) {
    throw new RefusedError(`${person.name} is on the list already.`)
  }
  // Someone who was waiting takes the seat with the booking they have.
  const waiting = waitingOn(studio, classId, dateId).find(isThem)
  if (waiting) {
    await changeDates(orgId, waiting.booking, [dateId], (entry) => ({
      ...entry,
      status: "confirmed",
      waitingSince: null,
      attended: true
    }))
    return
  }
  const booking: Booking = {
    kind: "booking",
    id: newId(),
    itemId: classId,
    ...person,
    answer: null,
    userIds: [],
    hostIds: [series.hostId],
    dates: [{ ...newDate(dateId, date.start, date.end, "confirmed"), attended: true }]
  }
  await saveRecords(orgId, [booking])
}

/** Refuses a date that can't move anymore, and a time that the booking's hosts don't have free. */
function requireOpenTime(studio: Studio, booking: Booking, dateId: string, start: string): EventType {
  const moving = booking.dates.find(({ id }) => id === dateId)
  if (!moving || !isOn(moving) || moving.end <= localNow()) {
    throw new RefusedError("This date is over or cancelled already.")
  }
  const eventType = requireEventType(studio, booking.itemId)
  const date = dateOf(start)
  const [day] = findOpenTimes(studio, eventType, {
    from: date,
    to: date,
    now: localNow(),
    hostIds: booking.hostIds,
    movingId: dateId
  })
  if (!day?.times.some((time) => time.start === start)) {
    throw new RefusedError("That time isn’t free anymore. Pick another one.")
  }
  return eventType
}

export interface MoveInput {
  bookingId: string
  dateId: string
  start: string
  comment?: string | undefined
}

/** Asks a guest to move. The appointment stays where it is until they say yes. */
export async function askToMove(orgId: string, { bookingId, dateId, start, comment }: MoveInput): Promise<void> {
  const studio = await loadStudio(orgId)
  const booking = requireBooking(studio, bookingId)
  const eventType = requireOpenTime(studio, booking, dateId, start)
  const [changed] = await changeDates(orgId, booking, [dateId], (date) => ({
    ...date,
    moveRequest: { start, comment: comment?.trim() ?? "" }
  }))
  if (changed) {
    emailLater(orgId, [
      {
        booking,
        email: {
          subject: `Can we move your ${nounOf(eventType.title)}?`,
          lines: [
            `From ${when(changed)}\nTo ${formatLongDate(start)}, ${formatTime(start)}`,
            ...(comment?.trim() ? [comment] : []),
            "It stays where it is until you answer."
          ]
        }
      }
    ])
  }
}

/** Moves one appointment to another time its hosts have free. */
export async function moveAppointment(orgId: string, { bookingId, dateId, start }: MoveInput): Promise<void> {
  const studio = await loadStudio(orgId)
  const booking = requireBooking(studio, bookingId)
  const { durationMinutes, requiresConfirmation } = requireOpenTime(studio, booking, dateId, start)
  const asked = booking.dates.find(({ id }) => id === dateId)?.moveRequest?.start === start
  await changeDates(orgId, booking, [dateId], (date) => ({
    ...date,
    start,
    end: addMinutes(start, durationMinutes),
    // A host who suggested the time already said yes to it.
    status: requiresConfirmation && !asked ? "pending" : date.status,
    moveRequest: null
  }))
}

/** Answers a host's request to move by keeping the time. */
export async function keepTime(orgId: string, bookingId: string, dateId: string): Promise<void> {
  const booking = requireBooking(await loadStudio(orgId), bookingId)
  await changeDates(orgId, booking, [dateId], (date) => ({ ...date, moveRequest: null }))
}

/** Everyone who's coming to a class date or waiting for it. */
const everyoneOn = (studio: Studio, classId: string, dateId: string) => [
  ...peopleOn(studio, classId, dateId),
  ...waitingOn(studio, classId, dateId)
]

/** A date of a class that can still change. */
function requireUpcoming(series: ClassSeries, dateId: string): ClassDate {
  const found = upcomingDates(series, localNow()).find(({ id }) => id === dateId)
  if (!found) {
    throw new RefusedError("This date has started, or it’s cancelled already.")
  }
  return found
}

/** Cancels one date of a class for everyone on it. */
export async function cancelClassDate(orgId: string, classId: string, dateId: string): Promise<number> {
  const studio = await loadStudio(orgId)
  const series = requireClass(studio, classId)
  requireUpcoming(series, dateId)
  const seats = everyoneOn(studio, classId, dateId)
  const bookings = seats.map(({ booking }) => ({
    ...booking,
    dates: booking.dates.map((date) =>
      date.id === dateId ? { ...date, status: "cancelled" as const, waitingSince: null } : date
    )
  }))
  const dates = series.dates.map((date) => (date.id === dateId ? { ...date, isCancelled: true } : date))
  await saveRecords(orgId, [{ ...series, dates }, ...bookings])
  emailLater(
    orgId,
    seats.map(({ booking, date }) => ({ booking, email: cancelledEmail(studio, booking, [date], undefined) }))
  )
  // Without a full date, people waiting for the whole class may have a seat on all the others.
  await fillSeats(orgId, classId, [])
  return seats.length
}

/** Moves one date of a class, and everyone on it. */
export async function moveClassDate(orgId: string, classId: string, dateId: string, start: string): Promise<number> {
  const studio = await loadStudio(orgId)
  const series = requireClass(studio, classId)
  const from = requireUpcoming(series, dateId)
  if (start <= localNow()) {
    throw new RefusedError("Pick a time that hasn’t passed.")
  }
  const minutes = (Date.parse(`${from.end}:00Z`) - Date.parse(`${from.start}:00Z`)) / 60_000
  const moved = { start, end: addMinutes(start, minutes) }
  if (dateOf(moved.end) !== dateOf(start)) {
    throw new RefusedError("Pick an earlier time, so the class ends the same day.")
  }
  const seats = everyoneOn(studio, classId, dateId)
  const dates = series.dates.map((date) => (date.id === dateId ? { ...date, ...moved } : date))
  await saveRecords(orgId, [
    { ...series, dates: dates.toSorted((one, other) => one.start.localeCompare(other.start)) },
    ...seats.map(({ booking }) => ({
      ...booking,
      dates: booking.dates.map((date) => (date.id === dateId ? { ...date, ...moved } : date))
    }))
  ])
  emailLater(
    orgId,
    seats.map(({ booking }) => ({
      booking,
      email: { subject: `Moved: ${series.title}`, lines: [`From ${when(from)}\nTo ${when(moved)}`] }
    }))
  )
  return seats.length
}

/** Whether someone came to one date. */
export async function markAttendance(
  orgId: string,
  { bookingId, dateId, attended }: { bookingId: string; dateId: string; attended: boolean | null }
): Promise<void> {
  const booking = requireBooking(await loadStudio(orgId), bookingId)
  await changeDates(orgId, booking, [dateId], (date) => ({ ...date, attended }))
}
