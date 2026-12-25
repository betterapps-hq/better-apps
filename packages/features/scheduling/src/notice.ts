// Whether a booking can still be moved or cancelled. The same answer is behind a button and the call it makes.
import { SchedulingError, type SchedulingErrorCode } from "./errors.js"
import { isMadeByHost, isPartOfIt, requestIn, seatsLeft, type BookedEvent, type LoadedEvent } from "./load.js"
import { minute } from "./localTime.js"
import type { EventRow } from "./schema.js"

export type Refusal = { code: SchedulingErrorCode; message: string }

/** Something with a start and its settings: an event, or the last date of a series. */
type Starting = { event: Pick<EventRow, "startTime" | "settings"> }

export type Asking = {
  now: Date
  /** Hosts and managers aren't held to what an event type says about notice. */
  isStaff: boolean
}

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

/** Why it's not the time to sign up, or `null` when it is. */
export function whyNotSignUp(starting: Starting, now: Date): Refusal | null {
  const { opensAt, closesAt, minimumBookingNotice } = starting.event.settings
  const time = now.getTime()
  const closed = (message: string): Refusal => ({ code: "CLOSED", message })
  if (hasStarted(starting, now)) {
    return closed("This has already started.")
  }
  if (opensAt !== null && time < Date.parse(opensAt)) {
    return closed("Sign-up hasn't opened yet.")
  }
  return (closesAt !== null && time >= Date.parse(closesAt)) || isTooLate(starting, minimumBookingNotice, now)
    ? closed("Sign-up has closed.")
    : null
}

/**
 * Why nobody can be added to an event, or `null` when someone can. Hosts and managers can add someone at any time, also
 * once it has started.
 */
export function whyNotJoin(loaded: LoadedEvent, { now, isStaff }: Asking): Refusal | null {
  if (loaded.event.status === "cancelled") {
    return { code: "CONFLICT", message: "This event was cancelled." }
  }
  const refusal = isStaff ? null : whyNotSignUp(loaded, now)
  return refusal ?? (seatsLeft(loaded) === 0 ? { code: "FULL", message: "This is full." } : null)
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
  if (isStaff || booking.isInvited || place.answeredAt === null) {
    return null
  }
  if (disableCancelling) {
    return { code: "FORBIDDEN", message: "Only a host can cancel this booking." }
  }
  return isTooLate(loaded, minimumCancellationNotice, now)
    ? { code: "CLOSED", message: "It's too late to cancel this booking." }
    : null
}
