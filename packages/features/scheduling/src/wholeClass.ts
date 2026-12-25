// Everyone in a class that's booked as a whole. Their booking says what they have in the class, and their row on each
// date that's left says the same. So a date's list and someone's calendar are read as for any other event. Whatever
// changes who's in it takes the class's next number, so two people can't both get the last seat.
import type { Where } from "better-apps"
import { findInClass } from "./alreadyIn.js"
import type { NewBooking } from "./booker.js"
import { changeBooking, claim, logSeries, send, type Draft } from "./change.js"
import { isPresent, requireActor, type Engine } from "./engine.js"
import { forbid, notFound } from "./errors.js"
import type { LettingIn } from "./joinEvent.js"
import {
  classOf,
  isBooked,
  isLeft,
  isPartOfIt,
  loadAround,
  loadBooking,
  loadSeries,
  notRunOut,
  readDirectory,
  type BookedEvent,
  type Directory,
  type LoadedBooking,
  type LoadedEvent,
  type LoadedSeries,
  type ReadOwn
} from "./load.js"
import { minute } from "./localTime.js"
import { aboutBooking, statusBefore } from "./messages.js"
import { addBooking } from "./newEvent.js"
import { refuse, whyNotJoinClass, type Refusal } from "./notice.js"
import { readNumbers } from "./numbers.js"
import { addPlace, countIn, hostIds, setPlace, takeOwnNumber } from "./places.js"
import type { Answer, BookingStatus } from "./records.js"
import {
  attendeeModel,
  bookingModel,
  eventModel,
  type AttendeeRow,
  type BookingRow,
  type EventRow,
  type SeriesRow
} from "./schema.js"
import type { OpenSeries } from "./seriesAccess.js"
import { toEndedBy } from "./views.js"

/** A class, with the dates that a place in it is for: the ones ahead, and the ones a host cancelled. */
export type ClassDates = { loaded: LoadedSeries; dates: LoadedEvent[] }

/** Reads the dates of a class that a place in it is for, the soonest first. The class itself has to be read before. */
export async function readClassDates(engine: Engine, loaded: LoadedSeries, readOwn?: ReadOwn): Promise<LoadedEvent[]> {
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

/** When the next date of a class starts, or `null` when none is left. */
const nextOf = (dates: readonly Pick<LoadedEvent, "event">[], now: Date): Date | null =>
  aheadIn(dates, now)[0]?.event.startTime ?? null

/** The class of a booking that's for all of it. */
const requireClass = (own: Pick<LoadedBooking, "booking" | "events">): LoadedSeries =>
  classOf(own) ?? notFound("series")

/** Why someone can't get a place in a class, or `null` when they can. */
export function whyNotIn(
  { series, crowd }: LoadedSeries,
  dates: readonly Pick<LoadedEvent, "event">[],
  now: Date,
  { isByStaff, allowConflicts = false }: LettingIn
): Refusal | null {
  if (!crowd) {
    return null
  }
  const refusal = whyNotJoinClass({ series, crowd, next: nextOf(dates, now) }, { now, isStaff: isByStaff })
  return refusal?.code === "FULL" && allowConflicts && crowd.taken < crowd.most ? null : refusal
}

type InClass = Pick<BookingRow, "requestId" | "answerBy" | "reason" | "endedBy" | "endedById">

/**
 * Changes what someone has in a class, on their booking and on each of its dates that are given. They're busy then on
 * the dates that are on, apart from one they said no to.
 */
function setMember(
  draft: Draft,
  loaded: LoadedSeries,
  { booking, events }: Pick<LoadedBooking, "booking" | "events">,
  { status, ...update }: { status: BookingStatus } & Partial<InClass>,
  said: Partial<AttendeeRow> = {}
): void {
  const has = { status, answerBy: null, ...update }
  if (loaded.crowd) {
    countIn(loaded.crowd, booking.status, status)
  }
  changeBooking(draft, booking, has)
  for (const date of events) {
    const { event, place } = date
    const { answer } = { ...place, ...said }
    const isBusy = (status === "confirmed" || status === "pending") && event.status === "scheduled" && answer !== "no"
    const [busyFrom, busyTo] = isBusy ? [event.startTime, event.endTime] : [null, null]
    setPlace(draft, date, place, { ...has, ...said, busyFrom, busyTo })
    date.ranOut = false
  }
}

/** Gives a booking a place in a class, on every date that's left and those a host cancelled. */
export function addMember(
  draft: Draft,
  { loaded, dates }: ClassDates,
  booking: BookingRow,
  { status, takesNumber }: { status: "confirmed" | "invited"; takesNumber: boolean }
): BookedEvent[] {
  if (loaded.crowd) {
    countIn(loaded.crowd, null, status)
  }
  return dates.map((date) => addPlace(draft, date, booking, { status, takesNumber }))
}

/** Asks the hosts of a class to let someone in, and sets the timer that ends it. */
function askToJoin(draft: Draft, loaded: LoadedSeries, own: LoadedBooking): void {
  const { now } = draft.engine
  const { confirmWithin } = loaded.series.settings
  const next = nextOf(own.events, now) ?? now
  const answerBy =
    confirmWithin === null ? next : new Date(Math.min(next.getTime(), now.getTime() + confirmWithin * minute))
  setMember(draft, loaded, own, { status: "pending", requestId: crypto.randomUUID(), answerBy })
  send(draft, "request.expire", { bookingId: own.booking.id }, { availableAt: answerBy, isInternal: true })
}

type Told = Pick<LoadedBooking, "booking" | "events" | "invitationComment"> & { directory: Directory }

/** Tells the app that someone got a place in a class, or asked for one, with the dates that are ahead. */
export function sendJoined(
  draft: Draft,
  { directory, ...own }: Told,
  type: "booking.confirmed" | "booking.requested",
  before: object
): void {
  const ahead = aheadIn(own.events, draft.engine.now)
  const about = ahead.map((loaded) => ({ loaded, before }))
  send(draft, type, aboutBooking(draft.engine, own, directory, about))
}

/** Someone's places in a class that something can still happen to, and a request in it that just ran out. */
const leftOf = ({ events }: Pick<LoadedBooking, "events">, now: Date): BookedEvent[] =>
  events.filter(({ event, place, ranOut }) => ranOut || (isLeft(event, now) && isPartOfIt(place)))

/** Gives someone who asked for a place in a class theirs, since a host said yes. */
export function letIn(draft: Draft, own: LoadedBooking & { directory: Directory }): void {
  const { engine } = draft
  const { booking } = own
  const loaded = requireClass(own)
  const events = leftOf(own, engine.now)
  const about = aheadIn(events, engine.now).map((date) => ({ loaded: date, before: statusBefore(date) }))
  if (about.length === 0) {
    refuse({ code: "CLOSED", message: "Every date of this has started." })
  }
  setMember(draft, loaded, { booking, events }, { status: "confirmed" })
  logSeries(draft, loaded.series, "confirmed", { bookingId: booking.id })
  send(draft, "booking.confirmed", aboutBooking(engine, own, own.directory, about))
}

/**
 * Saves what someone who was invited to a class says for all of it. Only a yes gives them a place. Returns the dates
 * it's about, with what they had there before.
 */
export async function answerForClass(
  draft: Draft,
  own: LoadedBooking,
  { answer, comment }: { answer: Answer; comment: string | null }
): Promise<{ loaded: BookedEvent; before: { previousStatus: BookingStatus } }[]> {
  const { now } = draft.engine
  const { booking } = own
  const loaded = requireClass(own)
  const events = leftOf(own, now)
  const about = aheadIn(events, now).map((date) => ({ loaded: date, before: statusBefore(date) }))
  const isYes = answer === "yes"
  const isNew = isYes && booking.status !== "confirmed"
  const forgotten = { proposedStartTime: null, proposedEndTime: null }
  setMember(
    draft,
    loaded,
    { booking, events },
    { status: isYes ? "confirmed" : "invited" },
    { answer, comment, answeredAt: now, ...forgotten }
  )
  if (isNew) {
    await readNumbers(draft, [booking.userId].filter(isPresent))
    events.forEach(({ place }) => takeOwnNumber(draft, place))
  }
  logSeries(draft, loaded.series, "answered", { bookingId: booking.id })
  return about
}

/** Ends what someone has in a class, because they gave it up or a host said no. */
export function endMember(
  draft: Draft,
  own: LoadedBooking & { directory: Directory },
  { status, reason }: { status: "cancelled" | "declined"; reason: string | null }
): void {
  const { engine, by } = draft
  const { booking, directory } = own
  const loaded = requireClass(own)
  const dates = leftOf(own, engine.now).map((date) => ({
    loaded: date,
    before: date.ranOut ? { previousStatus: "pending" as const } : statusBefore(date)
  }))
  setMember(
    draft,
    loaded,
    { booking, events: dates.map((one) => one.loaded) },
    { status, reason, endedBy: by.changedBy, endedById: by.userId }
  )
  logSeries(draft, loaded.series, status, { bookingId: booking.id })
  // Nobody has to hear about someone who's removed from a class that's cancelled or over.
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

/** Whether another date of the class that an event is in is still ahead. */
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

/** What a request becomes when the class it's for is cancelled. */
export const noLonger = (ending: Ending) => ({ ...ending, status: "cancelled", answerBy: null }) as const

/** Ends every request to join a class, since none of its dates is left. Whoever has a place keeps it, if one comes back. */
export function endRequests(draft: Draft, { id }: SeriesRow, ending: Ending): void {
  const { now } = draft.engine
  const asked: Where[] = [{ field: "seriesId", value: id }, { field: "status", value: "pending" }, ...notRunOut(now)]
  const update = { ...noLonger(ending), updatedAt: now }
  draft.first.push(
    {
      type: "updateMany",
      model: attendeeModel,
      where: [
        { field: "status", value: "pending" },
        { field: "bookingId", matches: asked }
      ],
      update: { ...update, busyFrom: null, busyTo: null }
    },
    // The rows are found by their booking, so that one goes second.
    { type: "updateMany", model: bookingModel, where: asked, update }
  )
}

type Joining = {
  opened: OpenSeries
  wanted: NewBooking
  readOwn: ReadOwn
  lettingIn: LettingIn
  /** Whether a host or manager does this for someone else, and agrees by that. */
  isForPerson: boolean
}

/** Books a class as a whole. Someone who's in it keeps the booking they have, and gets their place when they were invited. */
export async function joinClass(
  draft: Draft,
  { opened, wanted, readOwn, lettingIn, isForPerson }: Joining
): Promise<LoadedBooking> {
  const { engine } = draft
  const { booker, additionalFields, idempotencyKey, request } = wanted
  const [loaded = notFound("series")] = await loadSeries(engine, [opened.loaded.series.id])
  const { series } = loaded
  const [dates] = await Promise.all([
    readClassDates(engine, loaded, readOwn),
    readNumbers(draft, [booker.userId].filter(isPresent))
  ])
  const place = dates.filter(isBooked).sort((a, b) => Number(isInvited(a)) - Number(isInvited(b)))[0]
  // Dates that were just added get their people a part at a time, so someone's place on them can be missing still.
  const bookingId =
    place?.booking.id ??
    (aheadIn(dates, engine.now).length > 0 ? await findInClass(engine, series.id, booker.userId) : null)
  const known = bookingId === null ? null : await loadBooking(engine, bookingId)
  if (known && known.booking.status !== "invited" && series.status === "scheduled") {
    return known
  }
  if (!opened.canBook) {
    if (!engine.trusted) {
      requireActor(engine)
    }
    forbid("You can't book this.")
  }
  const directory = await readDirectory(engine, [...loaded.hostIds, ...dates.flatMap(hostIds)])
  // Someone who was invited doesn't need sign-up to be open, only a seat. Their booking was read after the class, so
  // the class that came with it says how many are left: its number is the one that this change takes.
  const refusal = known
    ? whyNotIn(requireClass(known), known.events, engine.now, { ...lettingIn, isByStaff: true })
    : whyNotIn(loaded, dates, engine.now, lettingIn)
  if (refusal) {
    refuse(refusal)
  }
  if (known) {
    if (additionalFields) {
      changeBooking(draft, known.booking, { additionalFields })
    }
    const about = await answerForClass(draft, known, { answer: "yes", comment: null })
    send(draft, "booking.confirmed", aboutBooking(engine, known, directory, about))
    return known
  }
  const booking = addBooking(draft, {
    ...booker,
    additionalFields,
    idempotencyKey,
    seriesId: series.id,
    status: "confirmed"
  })
  if (idempotencyKey !== null) {
    claim(draft, bookingModel, [{ field: "idempotencyKey", value: idempotencyKey }])
  }
  const events = addMember(draft, { loaded, dates }, booking, { status: "confirmed", takesNumber: true })
  const own: LoadedBooking = { booking, events, invitationComment: null }
  const isRequest = series.settings.requiresConfirmation && !isForPerson
  if (isRequest) {
    askToJoin(draft, loaded, own)
  }
  logSeries(draft, series, "booked", { bookingId: booking.id, details: request === null ? null : { request } })
  if (isRequest) {
    sendJoined(draft, { ...own, directory }, "booking.requested", {})
  } else {
    sendJoined(draft, { ...own, directory }, "booking.confirmed", { previousStatus: null })
  }
  return own
}

const isInvited = ({ place }: BookedEvent) => place.status === "invited"
