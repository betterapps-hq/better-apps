// Whether something can be booked, and whether a booking can still be moved or cancelled. The same answer is behind a
// button and the call it makes.
import { refuseInput, SchedulingError, type SchedulingErrorCode } from "./errors.js"
import {
  freeOf,
  isLeft,
  isMadeByHost,
  isMovedAlone,
  isPartOfIt,
  requestIn,
  seatsIn,
  seatsLeft,
  type BookedEvent,
  type Crowd,
  type LoadedEvent
} from "./load.js"
import { minute } from "./localTime.js"
import type { CannotBookReason, Viewer, Waitlist } from "./records.js"
import type { BookingRow, EventRow, SeriesRow } from "./schema.js"
import { isOnWaitlist, isWaitlistClosed, waitlistCloses } from "./waitlistTime.js"

export type Refusal = { code: SchedulingErrorCode; message: string }

/** Why someone can't book something, as a call says it and as a page can. */
export type BookRefusal = Refusal & { reason: CannotBookReason }

/** Something with a start and its settings: an event, or the last date of a series. */
type Starting = { event: Pick<EventRow, "startTime" | "settings"> }

export type Asking = {
  now: Date
  /** Hosts and managers aren't held to what an event type says about notice. */
  isStaff: boolean
}

export const notOpen: Refusal = { code: "TAKEN", message: "That time isn't open. Pick another one." }

export const full: BookRefusal = { code: "FULL", reason: "full", message: "This is full." }

const closed = (reason: CannotBookReason, message: string): BookRefusal => ({ code: "CLOSED", reason, message })

export function refuse({ code, message }: Refusal): never {
  throw new SchedulingError(code, message)
}

export const hasStarted = ({ event }: Starting, now: Date): boolean => event.startTime <= now

const isTooLate = ({ event }: Starting, notice: number, now: Date) =>
  event.startTime.getTime() - notice * minute < now.getTime()

/** Whether a host needs another time and has let the old one go. */
export const isWaitingForTime = ({ event, hosts }: Pick<BookedEvent, "event" | "hosts">) =>
  event.status === "cancelled" && requestIn(hosts)?.answer === "no"

/**
 * Whether a booking still has something on a date: a place, a request, an invitation, or a host's no that asks for
 * another time.
 */
export const isStillOpen = (loaded: BookedEvent): boolean =>
  isPartOfIt(loaded.place) || (loaded.place.status === "declined" && isWaitingForTime(loaded))

export const notAllowed: BookRefusal = { code: "FORBIDDEN", reason: "notAllowed", message: "You can't book this." }

export const wholeOnly: BookRefusal = {
  code: "CONFLICT",
  reason: "bookedAsWhole",
  message: "This series is booked as a whole. Book it with its `seriesId`."
}

const cancelledEvent: BookRefusal = {
  code: "CONFLICT",
  reason: "cancelled",
  message: "This event was cancelled."
}

export const cancelledSeries: BookRefusal = {
  code: "CONFLICT",
  reason: "cancelled",
  message: "This series was cancelled."
}

export const noDatesLeft = closed("ended", "There are no dates left to book.")

export const archived = closed("archived", "This can't be booked any more.")

export const paused = closed("paused", "This can't be booked at the moment.")

type Bookable = {
  /** Whether the app's rules let them book it. */
  isAllowed: boolean
  /** Whether they have a place, asked for one, or wait for one. */
  isIn: boolean
  /** Whether it's a date that's only booked together with the others. */
  isWholeOnly?: boolean
}

/**
 * What a page says about booking something, by why the time or the seats are in the way. What stays as it is comes
 * first: nobody has to wait for a seat in something they can't book anyway.
 */
export function toBookRights(
  refusal: BookRefusal | null,
  { isAllowed, isIn, isWholeOnly = false }: Bookable
): Pick<Viewer, "canBook" | "cannotBookReason"> {
  const reasons = [
    ...(refusal?.reason === "cancelled" ? [refusal.reason] : []),
    ...(isIn ? (["alreadyBooked"] as const) : []),
    ...(isWholeOnly ? [wholeOnly.reason] : []),
    ...(isAllowed ? [] : [notAllowed.reason]),
    ...(refusal ? [refusal.reason] : [])
  ]
  return { canBook: reasons.length === 0, cannotBookReason: reasons[0] ?? null }
}

/** The same for a booking, which has nothing to book. */
export const nothingToBook = { canBook: false, cannotBookReason: null, canJoinWaitlist: false } as const

/** Why it's before or after the time that sign-up is open, or `null` when it's in between. */
export function whyNotOpen(
  { opensAt, closesAt }: Pick<EventRow["settings"], "opensAt" | "closesAt">,
  now: Date
): BookRefusal | null {
  const time = now.getTime()
  if (opensAt !== null && time < Date.parse(opensAt)) {
    return closed("notOpenYet", "Sign-up hasn't opened yet.")
  }
  return closesAt !== null && time >= Date.parse(closesAt) ? closed("closed", "Sign-up has closed.") : null
}

/** Why it's not the time to sign up, or `null` when it is. */
export function whyNotSignUp(starting: Starting, now: Date): BookRefusal | null {
  const { settings } = starting.event
  if (hasStarted(starting, now)) {
    return closed("started", "This has already started.")
  }
  return (
    whyNotOpen(settings, now) ??
    (isTooLate(starting, settings.minimumBookingNotice, now) ? closed("closed", "Sign-up has closed.") : null)
  )
}

/** Why nobody can wait for something that's full, or `null` when someone can. `closes` is when its waitlist does. */
export function whyNotWait(
  waitlist: Waitlist | null,
  { crowd, closes }: { crowd: Crowd; closes: Date | null },
  now: Date
): Refusal | null {
  if (waitlist === null) {
    return full
  }
  if (isWaitlistClosed(closes, now)) {
    return { code: "CLOSED", message: "This is full, and its waitlist has closed." }
  }
  return crowd.waiting >= waitlist.size ? { code: "FULL", message: "This is full, and so is its waitlist." } : null
}

/**
 * Why nobody can be added to an event, or `null` when someone can. Hosts and managers can add someone at any time, also
 * once it has started.
 */
export function whyNotJoin(loaded: LoadedEvent, { now, isStaff }: Asking): BookRefusal | null {
  if (loaded.event.status === "cancelled") {
    return cancelledEvent
  }
  const refusal = isStaff ? null : whyNotSignUp(loaded, now)
  return refusal ?? (seatsLeft(loaded) === 0 ? full : null)
}

/** Hosts and managers can let someone in after it started, and past its seats when they ask for that. */
export type LettingIn = { isByStaff: boolean; allowConflicts?: boolean | undefined }

/**
 * Why someone who was invited can't get their place any more, or `null` when they can. For them, sign-up doesn't have
 * to be open.
 */
export function whyNotCome(
  { event, crowd }: LoadedEvent,
  now: Date,
  { isByStaff, allowConflicts = false }: LettingIn
): BookRefusal | null {
  if (event.status === "cancelled") {
    return cancelledEvent
  }
  if (!isByStaff && hasStarted({ event }, now)) {
    return closed("started", "This has already started.")
  }
  const seats = allowConflicts ? freeOf(crowd, crowd.most) : seatsIn(crowd, event.settings.capacity ?? crowd.most)
  return seats === 0 ? full : null
}

/**
 * Why someone can't get a place by booking an event, or `null` when they can. Someone who was invited books it too, to
 * say yes. A page and the call both go by this.
 */
export const whyNotEnter = (loaded: LoadedEvent, now: Date, entering: LettingIn): BookRefusal | null =>
  loaded.place?.status === "invited"
    ? whyNotCome(loaded, now, entering)
    : whyNotJoin(loaded, { now, isStaff: entering.isByStaff })

/** How someone signs up. */
export type Entering = LettingIn & {
  /** Whether they'd wait for a place in what's full. */
  waitlist?: boolean | undefined
  /** Whether a host or manager does this for them, and agrees by that. */
  isForPerson?: boolean | undefined
}

/** What signing up does: someone gets a place, they wait for one, or it's refused. */
export type Entry = { refusal: Refusal | null; waits: boolean }

/** Works out whether someone waits for what they can't get a place in. */
export function entryWith(
  refusal: Refusal | null,
  { crowd, closes, waitlist }: { crowd: Crowd; closes: Date | null; waitlist: Waitlist | null },
  now: Date,
  { allowConflicts, waitlist: canWait }: Entering
): Entry {
  if (refusal?.code !== "FULL") {
    return { refusal, waits: false }
  }
  if (allowConflicts && freeOf(crowd, crowd.most) > 0) {
    return { refusal: null, waits: false }
  }
  const whyNot = canWait ? whyNotWait(waitlist, { crowd, closes }, now) : refusal
  return { refusal: whyNot, waits: whyNot === null }
}

/** What happens when someone signs up for an event, or says yes to an invitation by that. */
export function entryTo(loaded: LoadedEvent, now: Date, entering: Entering): Entry {
  const { crowd, event } = loaded
  const refusal = whyNotEnter(loaded, now, entering)
  return entryWith(refusal, { crowd, closes: waitlistCloses(loaded), waitlist: event.settings.waitlist }, now, entering)
}

/** What's about a series that's booked as a whole, and never about one of its dates. */
const settingsOfSeries = [
  "capacity",
  "waitlist",
  "isPublic",
  "opensAt",
  "closesAt",
  "minimumBookingNotice",
  "requiresConfirmation",
  "confirmWithin",
  "minimumCancellationNotice",
  "disableCancelling"
] as const

/** Refuses a change to some dates of a series that's booked as a whole when it's about the series. */
export function refuseSeriesSettings(input: Partial<Record<(typeof settingsOfSeries)[number], unknown>>): void {
  const found = settingsOfSeries.filter((name) => input[name] !== undefined)
  if (found.length > 0) {
    refuseInput(
      `This series is booked as a whole, so its \`${found[0]}\` is for all of it. Change it with \`updateSeries\`.`,
      [found[0]!]
    )
  }
}

/** A series that's booked as a whole, with who's in it. */
export type WholeSeries = {
  series: SeriesRow
  crowd: Crowd
  /** When its next date starts, or `null` when none is left. */
  next: Date | null
}

/**
 * Why nobody can be added to a series that's booked as a whole, or `null` when someone can. Once it's under way, only a
 * later `closesAt` keeps it open, and hosts and managers can add someone while there's a date left.
 */
export function whyNotJoinSeries({ series, crowd, next }: WholeSeries, { now, isStaff }: Asking): BookRefusal | null {
  const { settings, status, firstStartTime } = series
  if (status === "cancelled") {
    return cancelledSeries
  }
  if (next === null) {
    return noDatesLeft
  }
  const starting = { event: { startTime: settings.closesAt === null ? firstStartTime : next, settings } }
  const refusal = isStaff ? null : whyNotSignUp(starting, now)
  return refusal ?? (seatsIn(crowd, settings.capacity ?? crowd.most) === 0 ? full : null)
}

/** Someone's booking of a series as a whole, with the series and their places on its dates. */
export type Membership = { booking: BookingRow; series: SeriesRow; events: readonly BookedEvent[] }

/**
 * Why someone can't leave a series that's booked as a whole, or `null` when they can. The start is its next date, and
 * they give up the dates that are left.
 */
export function whyNotLeave({ booking, series, events }: Membership, { now, isStaff }: Asking): Refusal | null {
  const { disableCancelling, minimumCancellationNotice } = series.settings
  const left = events.filter(({ event, place }) => isLeft(event, now) && isPartOfIt(place))
  const ahead = left.filter(({ event }) => event.status === "scheduled")
  if (left.length === 0) {
    return { code: "CLOSED", message: "Every date of this has started, so it can't be cancelled." }
  }
  // Nobody has to come at times a host picked for the series since they said yes. For one date, they say no to that.
  const hasNewTime = ahead.some(({ event, place }) => place.answeredAt === null && !isMovedAlone(event))
  if (ahead.length === 0 || isStaff || booking.isInvited || hasNewTime || isOnWaitlist(booking.status)) {
    return null
  }
  if (disableCancelling) {
    return { code: "FORBIDDEN", message: "Only a host can cancel this booking." }
  }
  if (booking.waitNumber !== null) {
    return null
  }
  const next = Math.min(...ahead.map(({ event }) => event.startTime.getTime()))
  return next - minimumCancellationNotice * minute < now.getTime()
    ? { code: "CLOSED", message: "It's too late to cancel this booking." }
    : null
}

/** Why someone can't move a booking, or `null` when they can. */
export function whyNotReschedule(loaded: BookedEvent, { now, isStaff }: Asking): Refusal | null {
  const { event, hosts, place, booking } = loaded
  const { disableRescheduling, minimumRescheduleNotice } = event.settings
  if (booking.isInvited) {
    return { code: "FORBIDDEN", message: "Someone who was invited can propose another time with their answer." }
  }
  if (isMadeByHost(event) && event.seriesId === null) {
    return { code: "CONFLICT", message: "This has one date. Cancel it and sign up for another one instead." }
  }
  if (!isStillOpen(loaded)) {
    const what = place.status === "declined" ? "declined" : "cancelled"
    return { code: "CONFLICT", message: `This booking was ${what}, so it can't be moved.` }
  }
  if (isOnWaitlist(place.status)) {
    return { code: "CONFLICT", message: "This is still waiting for a place, so it can't be moved." }
  }
  if (isWaitingForTime(loaded)) {
    return null
  }
  if (event.status === "cancelled") {
    return { code: "CONFLICT", message: "This event was cancelled, so it can't be moved." }
  }
  if (hasStarted(loaded, now)) {
    return { code: "CLOSED", message: "This has already started, so it can't be moved." }
  }
  if (isStaff || requestIn(hosts)) {
    return null
  }
  if (disableRescheduling) {
    return { code: "FORBIDDEN", message: "Only a host can move this booking." }
  }
  return isTooLate(loaded, minimumRescheduleNotice, now)
    ? { code: "CLOSED", message: "It's too late to move this booking." }
    : null
}

/** Why someone can't cancel a place they still have, or `null` when they can. */
export function whyNotCancel(loaded: BookedEvent, { now, isStaff }: Asking): Refusal | null {
  const { event, booking, place } = loaded
  const { disableCancelling, minimumCancellationNotice } = event.settings
  if (event.status === "cancelled") {
    return null
  }
  if (hasStarted(loaded, now)) {
    return { code: "CLOSED", message: "This has already started, so it can't be cancelled." }
  }
  // Nobody has to come at a time a host picked since they said yes, or to something they were only asked to come to.
  if (isStaff || booking.isInvited || place.answeredAt === null || isOnWaitlist(place.status)) {
    return null
  }
  if (disableCancelling) {
    return { code: "FORBIDDEN", message: "Only a host can cancel this booking." }
  }
  // They may have made other plans by the time a place came free.
  if (place.waitNumber !== null) {
    return null
  }
  return isTooLate(loaded, minimumCancellationNotice, now)
    ? { code: "CLOSED", message: "It's too late to cancel this booking." }
    : null
}
