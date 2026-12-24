// Whether a booking can still be moved or cancelled. The same answer is behind a button and the call it makes.
import { SchedulingError, type SchedulingErrorCode } from "./errors.js"
import { isIn, requestIn, type BookedEvent } from "./load.js"
import { minute } from "./localTime.js"

export type Refusal = { code: SchedulingErrorCode; message: string }

type Asking = {
  now: Date
  /** Hosts and managers aren't held to what an event type says about notice. */
  isStaff: boolean
}

export function refuse({ code, message }: Refusal): never {
  throw new SchedulingError(code, message)
}

const hasStarted = ({ event }: BookedEvent, now: Date) => event.startTime <= now

const isTooLate = ({ event }: BookedEvent, notice: number, now: Date) =>
  event.startTime.getTime() - notice * minute < now.getTime()

/** Whether a host needs another time and has let the old one go. */
export const isWaitingForTime = ({ event, hosts }: Pick<BookedEvent, "event" | "hosts">) =>
  event.status === "cancelled" && requestIn(hosts)?.answer === "no"

/** Whether a booking still has something on a date: a place, a request, or a host's no that asks for another time. */
export const isStillOpen = (loaded: BookedEvent): boolean =>
  isIn(loaded.place) || (loaded.place.status === "declined" && isWaitingForTime(loaded))

/** Why someone can't move a booking, or `null` when they can. */
export function whyNotReschedule(loaded: BookedEvent, { now, isStaff }: Asking): Refusal | null {
  const { event, hosts, place } = loaded
  const { disableRescheduling, minimumRescheduleNotice } = event.settings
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
  const { event } = loaded
  const { disableCancelling, minimumCancellationNotice } = event.settings
  if (event.status === "cancelled") {
    return null
  }
  if (hasStarted(loaded, now)) {
    return { code: "CLOSED", message: "This has already started, so it can't be cancelled." }
  }
  // Nobody has to come at a time a host picked for them.
  if (isStaff || event.changedAlone.includes("startTime")) {
    return null
  }
  if (disableCancelling) {
    return { code: "FORBIDDEN", message: "Only a host can cancel this booking." }
  }
  return isTooLate(loaded, minimumCancellationNotice, now)
    ? { code: "CLOSED", message: "It's too late to cancel this booking." }
    : null
}
