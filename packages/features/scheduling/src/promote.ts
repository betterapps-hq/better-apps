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

/** Whether they were on the waitlist, and their time on it is up. Nothing has saved that yet. */
const isOver = ({ ranOut }: Pick<BookedEvent, "ranOut">) => ranOut === "offered" || ranOut === "waitlisted"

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
  if (loaded.series.status === "cancelled" && isPartOfIt(booking)) {
    refuse({ code: "CONFLICT", message: "This class was cancelled." })
  }
  if (booking.status === "confirmed") {
    return
  }
  const ranOut = events.some(isOver)
  const refusal = whyNotPromote({ status: booking.status, ranOut, crowd: loaded.crowd })
  if (refusal) {
    refuse(refusal)
  }
  giveMember(draft, loaded, opened, directory, { isAgreed: true })
}

const whyNotOn = (loaded: BookedEvent) =>
  whyNotPromote({ status: loaded.place.status, ranOut: isOver(loaded), crowd: loaded.crowd })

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
      const dates = theirs.filter((loaded) => loaded.event.status === "scheduled" && whyNotOn(loaded) === null)
      const waiting = theirs.filter((loaded) => isOver(loaded) || isOnWaitlist(loaded.place.status))
      const hasPlace = ({ event, place }: BookedEvent) => event.status === "scheduled" && place.status === "confirmed"
      if (waiting.length === 0 && theirs.some(hasPlace)) {
        return
      }
      const [first] = waiting.length > 0 ? waiting : theirs
      if (dates.length === 0 && first) {
        requireOn(first)
        refuse(whyNotOn(first) ?? full)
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
      if (loaded.place.status === "confirmed") {
        return
      }
      const refusal = whyNotOn(loaded)
      if (refusal) {
        refuse(refusal)
      }
      givePlaces(draft, opened, opened.directory, [loaded], { isAgreed: true })
    }
  })
  return shown
}
