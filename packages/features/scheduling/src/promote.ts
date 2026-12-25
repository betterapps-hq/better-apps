// Giving someone on a waitlist a place at once, past everyone who's before them.
import { isStaff, standingsFor, type OpenBooking, type ShownBooking } from "./access.js"
import { changeOpened, dateIn } from "./bookingChange.js"
import { byStaff, type Draft } from "./change.js"
import type { Config } from "./config.js"
import { engineOf, requireActor, type Context, type Engine } from "./engine.js"
import { forbid } from "./errors.js"
import type { Parsed } from "./inputs.js"
import { classOf, freeOf, isPartOfIt, type BookedEvent, type Crowd, type LoadedSeries } from "./load.js"
import { full, refuse, type Refusal } from "./notice.js"
import type { BookingStatus } from "./records.js"
import { givePlaces, giveMember } from "./waitlist.js"
import { isOnWaitlist } from "./waitlistTime.js"

function requireStaffIn(engine: Engine, isTheirs: boolean): void {
  if (!isTheirs) {
    requireActor(engine)
    forbid("Only a host or manager can give someone a place from the waitlist.")
  }
}

type Waiting = { status: BookingStatus | "replaced" | null; ranOut: boolean; crowd: Crowd | null }

/** Why someone can't be given a place, or `null` when they can. A place that's held for them is a seat they have. */
function whyNotPromote({ status, ranOut, crowd }: Waiting): Refusal | null {
  if (ranOut) {
    return { code: "CLOSED", message: "They're off the waitlist, since their time on it is up." }
  }
  if (!isOnWaitlist(status)) {
    return { code: "CONFLICT", message: "They aren't on the waitlist." }
  }
  return status === "waitlisted" && crowd && freeOf(crowd, crowd.most) === 0 ? full : null
}

/** Gives them their place in a class that's booked as a whole. Someone who has it already keeps it. */
function promoteInClass(draft: Draft, opened: OpenBooking, loaded: LoadedSeries): void {
  const { booking, events, directory } = opened
  if (booking.status === "confirmed") {
    return
  }
  const ranOut = events.some((date) => date.ranOut === "offered" || date.ranOut === "waitlisted")
  const refusal = whyNotPromote({ status: booking.status, ranOut, crowd: loaded.crowd })
  if (refusal) {
    refuse(refusal)
  }
  giveMember(draft, loaded, opened, directory, { isAgreed: true })
}

const canBePromoted = ({ event, place, ranOut, crowd }: BookedEvent) =>
  event.status === "scheduled" && whyNotPromote({ status: place.status, ranOut: ranOut !== null, crowd }) === null

function requireOn({ event, place }: BookedEvent): void {
  if (event.status === "cancelled" && isPartOfIt(place)) {
    refuse({ code: "CONFLICT", message: "This event was cancelled." })
  }
}

export async function promoteBooking(
  config: Config,
  context: Context,
  asked: Parsed<"promoteBooking">
): Promise<ShownBooking> {
  const engine = engineOf(config, context)
  const { shown } = await changeOpened(engine, "promoteBooking", asked, config.inputs.promoteBooking, {
    allow: (opened) => requireStaffIn(engine, standingsFor(opened).some(isStaff)),
    by: () => byStaff(engine),
    work: (draft, opened) => {
      const inClass = classOf(opened)
      if (inClass) {
        promoteInClass(draft, opened, inClass)
        return
      }
      const theirs = opened.events.filter((_, index) => isStaff(opened.standings[index]!))
      const dates = theirs.filter(canBePromoted)
      const isWaiting = ({ place, ranOut }: BookedEvent) => ranOut !== null || isOnWaitlist(place.status)
      const waiting = theirs.filter(isWaiting)
      if (dates.length === 0 && waiting.length === 0 && theirs.some(({ place }) => place.status === "confirmed")) {
        return
      }
      const [first] = waiting.length > 0 ? waiting : theirs
      if (dates.length === 0 && first) {
        requireOn(first)
        const { place, ranOut, crowd } = first
        refuse(whyNotPromote({ status: place.status, ranOut: ranOut !== null, crowd }) ?? full)
      }
      givePlaces(draft, opened, opened.directory, dates, { isAgreed: true })
    }
  })
  return shown
}

export async function promoteBookingEvent(
  config: Config,
  context: Context,
  asked: Parsed<"promoteBookingEvent">
): Promise<ShownBooking> {
  const engine = engineOf(config, context)
  const { shown } = await changeOpened(engine, "promoteBookingEvent", asked, config.inputs.promoteBookingEvent, {
    allow: (opened, { eventId }) => requireStaffIn(engine, isStaff(dateIn(opened, eventId).standing)),
    by: () => byStaff(engine),
    work: (draft, opened, { eventId }) => {
      const { loaded } = dateIn(opened, eventId)
      if (classOf(opened)) {
        refuse({
          code: "CONFLICT",
          message: "This class is booked as a whole. Give them a place in all of it with `promoteBooking`."
        })
      }
      requireOn(loaded)
      const { place, ranOut, crowd } = loaded
      if (place.status === "confirmed") {
        return
      }
      const refusal = whyNotPromote({ status: place.status, ranOut: ranOut !== null, crowd })
      if (refusal) {
        refuse(refusal)
      }
      givePlaces(draft, opened, opened.directory, [loaded], { isAgreed: true })
    }
  })
  return shown
}
