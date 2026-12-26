// Everyone in a series that's booked as a whole. Their booking says what they have in the series, and their row on each
// date that's left says the same. So a date's list and someone's calendar are read as for any other event. Whatever
// changes who's in it takes the series' next number, so two people can't both get the last seat.
import type { Where } from "better-apps"
import { stepOf } from "./answerStep.js"
import { changeBooking, changePlaces, logSeries, send, type Draft, type PlaceUpdate } from "./change.js"
import { isPresent, type Engine } from "./engine.js"
import { notFound } from "./errors.js"
import {
  wholeSeriesOf,
  endedByRule,
  isLeft,
  isPartOfIt,
  loadAround,
  notRunOut,
  partOfIt,
  type BookedEvent,
  type Directory,
  type LoadedBooking,
  type LoadedEvent,
  type LoadedSeries,
  type ReadOwn
} from "./load.js"
import { minute } from "./localTime.js"
import { aboutBooking, aboutConfirmed, aboutWaiting, statusBefore } from "./messages.js"
import { refuse, whyNotJoinSeries, type LettingIn, type Refusal } from "./notice.js"
import { readNumbers } from "./numbers.js"
import { addPlace, countIn, setPlace, takeOwnNumber } from "./places.js"
import type { Answer, BookingStatus } from "./records.js"
import { bookingModel, eventModel, type AttendeeRow, type BookingRow, type EventRow, type SeriesRow } from "./schema.js"
import { toEndedBy } from "./views.js"

/** A series, with the dates that a place in it is for: the ones ahead, and the ones a host cancelled. */
export type SeriesDates = { loaded: LoadedSeries; dates: LoadedEvent[] }

/**
 * Reads the dates of a series that a place in it is for, the soonest first. The series itself has to be read before.
 */
export async function readSeriesDates(engine: Engine, loaded: LoadedSeries, readOwn?: ReadOwn): Promise<LoadedEvent[]> {
  const rows = await engine.db.findMany<EventRow>({
    model: eventModel,
    where: [{ field: "seriesId", value: loaded.series.id }],
    matchAny: [[{ field: "startTime", operator: "gt", value: engine.now }], [{ field: "status", value: "cancelled" }]],
    sortBy: [
      { field: "startTime", direction: "asc" },
      { field: "id", direction: "asc" }
    ]
  })
  return loadAround(engine, rows, readOwn, loaded)
}

/** The dates that are on and still ahead. */
export const aheadIn = <Date extends Pick<LoadedEvent, "event">>(
  dates: readonly Date[],
  now: globalThis.Date
): Date[] => dates.filter(({ event }) => event.status === "scheduled" && event.startTime > now)

/** When the next date of a series starts, or `null` when none is left. */
export const nextOf = (dates: readonly Pick<LoadedEvent, "event">[], now: Date): Date | null =>
  aheadIn(dates, now)[0]?.event.startTime ?? null

/** The series of a booking that's for all of it. */
export const requireWholeSeries = (own: Pick<LoadedBooking, "booking" | "events">): LoadedSeries =>
  wholeSeriesOf(own) ?? notFound("series")

/** Why someone can't get a place in a series, or `null` when they can. */
export function whyNotIn(
  { series, crowd }: LoadedSeries,
  dates: readonly Pick<LoadedEvent, "event">[],
  now: Date,
  { isByStaff, allowConflicts = false }: LettingIn
): Refusal | null {
  if (!crowd) {
    return null
  }
  const refusal = whyNotJoinSeries({ series, crowd, next: nextOf(dates, now) }, { now, isStaff: isByStaff })
  return refusal?.code === "FULL" && allowConflicts && crowd.taken < crowd.most ? null : refusal
}

type InSeries = Pick<BookingRow, "waitNumber" | "requestId" | "answerBy" | "reason" | "endedBy" | "endedById">

/**
 * Counts someone who joins a series, leaves it, or gets their yes, so whoever is next on its waitlist gets a free
 * place.
 */
function countMember(
  { waitedFor }: Draft,
  loaded: LoadedSeries,
  before: BookingRow["status"],
  after: BookingStatus
): void {
  if (loaded.crowd) {
    countIn(loaded.crowd, before, after)
    waitedFor.series.set(loaded.series.id, loaded)
  }
}

/**
 * Changes what someone has in a series, on their booking and on each of its dates that's left. They're busy then on the
 * dates that are on, apart from one they said no to.
 *
 * Nothing else changes the status of someone who's in a series, so a row either says what the booking says or is over.
 * That's why this also ends what they still hoped for on a date that has started. It could run out later otherwise, and
 * take the place they have by then.
 */
export function setMember(
  draft: Draft,
  loaded: LoadedSeries,
  own: Pick<LoadedBooking, "booking" | "events">,
  { status, ...update }: { status: BookingStatus } & Partial<InSeries>,
  said: PlaceUpdate = {}
): void {
  const { now } = draft.engine
  const { booking } = own
  const left = leftOf(own, now)
  const has = { status, answerBy: null, ...update }
  const isSame = booking.status === status
  countMember(draft, loaded, booking.status, status)
  changeBooking(draft, booking, has)
  for (const date of own.events.filter((one) => !left.includes(one) && isHopeful(one.place))) {
    const { place } = date
    setPlace(draft, date, place, endedByRule(place.status === "pending" ? "noAnswer" : "waitlistClosed"))
  }
  for (const date of left) {
    setPlace(draft, date, date.place, { ...has, ...said })
    date.ranOut = null
    date.ahead = isSame ? date.ahead : 0
  }
}

/** Gives a booking a place in a series, on every date that's left and those a host cancelled. */
export function addMember(
  draft: Draft,
  { loaded, dates }: SeriesDates,
  booking: BookingRow,
  { status, takesNumber }: { status: "confirmed" | "waitlisted" | "invited"; takesNumber: boolean }
): BookedEvent[] {
  countMember(draft, loaded, null, status)
  return dates.map((date) => addPlace(draft, date, booking, { status, takesNumber }))
}

/** Asks the hosts of a series to let someone in, and sets the timer that ends it. */
export function askToJoin(draft: Draft, loaded: LoadedSeries, own: Pick<LoadedBooking, "booking" | "events">): void {
  const { now } = draft.engine
  const { confirmWithin } = loaded.series.settings
  const next = nextOf(own.events, now) ?? now
  const answerBy =
    confirmWithin === null ? next : new Date(Math.min(next.getTime(), now.getTime() + confirmWithin * minute))
  setMember(draft, loaded, own, { status: "pending", requestId: crypto.randomUUID(), answerBy })
  send(draft, "request.expire", { bookingId: own.booking.id }, { availableAt: answerBy, isInternal: true })
}

type Told = Pick<LoadedBooking, "booking" | "events" | "invitationComment"> & { directory: Directory }

/**
 * Tells the app that someone got a place in a series, asked for one, or waits for one, with the dates that are ahead.
 */
export function sendJoined(draft: Draft, { directory, ...own }: Told): void {
  const { engine } = draft
  const ahead = aheadIn(own.events, engine.now)
  switch (own.booking.status) {
    case "pending": {
      const about = ahead.map((loaded) => ({ loaded, before: {} }))
      send(draft, "booking.requested", aboutBooking(engine, own, directory, about))
      break
    }
    case "waitlisted":
      send(draft, "waitlist.joined", aboutWaiting(engine, own, directory, ahead))
      break
    default: {
      const about = ahead.map((loaded) => ({ loaded, before: { previousStatus: null } }))
      send(draft, "booking.confirmed", aboutConfirmed(engine, own, directory, about))
    }
  }
}

/** Someone's places in a series that something can still happen to, and a request in it that just ran out. */
export const leftOf = ({ events }: Pick<LoadedBooking, "events">, now: Date): BookedEvent[] =>
  events.filter(({ event, place, ranOut }) => ranOut || (isLeft(event, now) && isPartOfIt(place)))

/** Gives someone who asked for a place in a series theirs, since a host said yes. */
export function letIn(draft: Draft, own: LoadedBooking & { directory: Directory }): void {
  const { engine } = draft
  const { booking } = own
  const loaded = requireWholeSeries(own)
  const events = leftOf(own, engine.now)
  const about = aheadIn(events, engine.now).map((date) => ({ loaded: date, before: statusBefore(date) }))
  if (about.length === 0) {
    refuse({ code: "CLOSED", message: "Every date of this has started." })
  }
  setMember(draft, loaded, own, { status: "confirmed" })
  logSeries(draft, loaded.series, "confirmed", { bookingId: booking.id })
  send(draft, "booking.confirmed", aboutConfirmed(engine, own, own.directory, about))
}

/**
 * Saves what someone who was invited to a series says for all of it, and gives or takes their place when that's what it
 * does. Returns the dates it's about, with what they had there before.
 */
export async function answerForSeries(
  draft: Draft,
  own: LoadedBooking,
  { answer, comment }: { answer: Answer; comment: string | null }
): Promise<{ loaded: BookedEvent; before: { previousStatus: BookingStatus } }[]> {
  const { now } = draft.engine
  const { booking } = own
  const loaded = requireWholeSeries(own)
  const events = leftOf(own, now)
  const about = aheadIn(events, now).map((date) => ({ loaded: date, before: statusBefore(date) }))
  const said = { answer, comment, answeredAt: now, proposedStartTime: null, proposedEndTime: null }
  const step = stepOf(booking, booking, answer)
  const wereFree = events.filter(({ place }) => place.busyFrom === null)
  await readNumbers(draft, [booking.userId].filter(isPresent))
  if (step === "comeIn" || step === "stayOut") {
    const status = step === "comeIn" ? "confirmed" : "invited"
    setMember(draft, loaded, own, { status, waitNumber: null }, { ...said, waitNumber: null })
  } else {
    const status = partOfIt.find((one) => one === booking.status) ?? "invited"
    setMember(draft, loaded, own, { status, answerBy: booking.answerBy }, said)
  }
  // A yes for all of it is also one for a date that they said no to before.
  wereFree.filter(({ place }) => place.busyFrom !== null).forEach(({ place }) => takeOwnNumber(draft, place))
  logSeries(draft, loaded.series, "answered", { bookingId: booking.id })
  return about
}

/** Ends what someone has in a series, because they gave it up or a host said no. */
export function endMember(
  draft: Draft,
  own: LoadedBooking & { directory: Directory },
  { status, reason }: { status: "cancelled" | "declined"; reason: string | null }
): void {
  const { engine, by } = draft
  const { booking, directory } = own
  const loaded = requireWholeSeries(own)
  const dates = leftOf(own, engine.now).map((date) => ({
    loaded: date,
    before: statusBefore(date)
  }))
  setMember(draft, loaded, own, { status, reason, endedBy: by.changedBy, endedById: by.userId })
  logSeries(draft, loaded.series, status, { bookingId: booking.id })
  // Nobody has to hear about someone who's removed from a series that's cancelled or over.
  const ahead = aheadIn(
    dates.map((one) => one.loaded),
    engine.now
  )
  if (ahead.length > 0 || dates.some(({ before }) => before.previousStatus === "pending")) {
    send(draft, `booking.${status}`, {
      ...aboutBooking(engine, own, directory, dates),
      reason,
      endedBy: toEndedBy(directory, booking, by.changedBy, by.userId)
    })
  }
}

/** Whether another date of the series that an event is in is still ahead. */
export async function hasDateAhead({ db, now }: Engine, { id, seriesId }: EventRow): Promise<boolean> {
  const where: Where[] = [
    { field: "seriesId", value: seriesId },
    { field: "startTime", operator: "gt", value: now },
    { field: "status", value: "scheduled" },
    { field: "id", operator: "ne", value: id }
  ]
  return (await db.findOne({ model: eventModel, where, select: ["id"] })) !== null
}

type Ending = Pick<BookingRow, "reason" | "endedBy" | "endedById">

/** What a request becomes when the series it's for is cancelled. */
export const noLonger = (ending: Ending) => ({ ...ending, status: "cancelled", answerBy: null }) as const

/** Who wants to be in a series and has no place yet, so they lose that with it. */
export const hopeful = ["pending", "offered", "waitlisted"] as const satisfies readonly BookingStatus[]

export const isHopeful = ({ status }: Pick<AttendeeRow, "status"> | Pick<BookingRow, "status">): boolean =>
  hopeful.some((one) => one === status)

/**
 * Ends every request to join a series, and its waitlist, since none of its dates is left. Whoever has a place keeps it,
 * if one comes back.
 */
export function endRequests(draft: Draft, { id }: SeriesRow, ending: Ending): void {
  const { now } = draft.engine
  const update = { ...noLonger(ending), updatedAt: now }
  // Someone whose request ran out hears that from its own timer.
  const asked: Where[] = [{ field: "status", value: "pending" }, ...notRunOut(now)]
  const waiting: Where[] = [{ field: "status", operator: "in", value: ["offered", "waitlisted"] }]
  for (const where of [asked, waiting]) {
    const theirs: Where[] = [{ field: "seriesId", value: id }, ...where]
    const free = { busyFrom: null, busyTo: null }
    changePlaces(draft, [where[0]!, { field: "bookingId", matches: theirs }], { ...update, ...free })
    // The rows are found by their booking, so that one goes second.
    draft.first.push({ type: "updateMany", model: bookingModel, where: theirs, update })
  }
}
