// Signing up for a series that's booked as a whole.
import { findInSeries } from "./alreadyIn.js"
import { stepAgain } from "./answerStep.js"
import type { NewBooking } from "./booker.js"
import { changeBooking, changePlace, claim, logSeries, send, type Draft } from "./change.js"
import { isPresent, requireActor } from "./engine.js"
import { notFound } from "./errors.js"
import {
  isBooked,
  loadBooking,
  loadSeries,
  readDirectory,
  type BookedEvent,
  type Directory,
  type LoadedBooking,
  type LoadedEvent,
  type LoadedSeries,
  type ReadOwn
} from "./load.js"
import { aboutConfirmed, aboutWaiting } from "./messages.js"
import { addBooking } from "./newEvent.js"
import {
  cancelledSeries,
  entryWith,
  full,
  notAllowed,
  refuse,
  whyNotJoinSeries,
  type Entering,
  type Entry
} from "./notice.js"
import { readNumbers } from "./numbers.js"
import { hostIds } from "./places.js"
import { bookingModel } from "./schema.js"
import type { OpenSeries } from "./seriesAccess.js"
import { giveMember } from "./waitlist.js"
import { seriesWaitlistCloses } from "./waitlistTime.js"
import {
  addMember,
  aheadIn,
  answerForSeries,
  askToJoin,
  leftOf,
  nextOf,
  readSeriesDates,
  requireWholeSeries,
  sendJoined,
  setMember
} from "./wholeSeries.js"

type Joining = {
  opened: OpenSeries
  /** The series, when it was just read and nothing changed it yet. */
  known: LoadedSeries | null
  wanted: NewBooking
  readOwn: ReadOwn
  entering: Entering
}

/** What happens when someone signs up for a series, or says yes to an invitation by that. */
function entryToSeries(
  { series, crowd }: LoadedSeries,
  dates: readonly Pick<LoadedEvent, "event">[],
  now: Date,
  entering: Entering
): Entry {
  if (!crowd) {
    return { refusal: null, waits: false }
  }
  const refusal = whyNotJoinSeries({ series, crowd, next: nextOf(dates, now) }, { now, isStaff: entering.isByStaff })
  const has = { crowd, closes: seriesWaitlistCloses(series), waitlist: series.settings.waitlist }
  return entryWith(refusal, has, now, entering)
}

/**
 * Books a series again for someone who's part of it. They keep their booking, and get their place when it waits for
 * them.
 */
async function joinAgain(
  draft: Draft,
  known: LoadedBooking,
  { directory, entering }: { directory: Directory; entering: Entering }
): Promise<void> {
  const { engine } = draft
  const { now } = engine
  const { booking } = known
  // Their booking was read after the series, so the series that came with it says how many seats are left: its number
  // is the one that this change takes.
  const loaded = requireWholeSeries(known)
  const said = { answer: "yes", comment: null, answeredAt: now } as const
  if (stepAgain(booking, entering) === "take") {
    if (booking.status === "waitlisted" && loaded.crowd && loaded.crowd.taken >= loaded.crowd.most) {
      refuse(full)
    }
    giveMember(draft, loaded, known, directory, { isAgreed: entering.isForPerson || entering.allowConflicts, said })
    return
  }
  // Someone who was invited doesn't need sign-up to be open, only a seat.
  const { refusal, waits } = entryToSeries(loaded, known.events, now, { ...entering, isByStaff: true })
  if (refusal) {
    refuse(refusal)
  }
  if (!waits) {
    const about = await answerForSeries(draft, known, { answer: "yes", comment: null })
    send(draft, "booking.confirmed", aboutConfirmed(engine, known, directory, about))
    return
  }
  const { series, crowd } = loaded
  const events = leftOf(known, now)
  const ahead = crowd?.waiting ?? 0
  logSeries(draft, series, "answered", { bookingId: booking.id })
  const waitNumber = series.lastNumber
  setMember(draft, loaded, known, { status: "waitlisted", waitNumber }, { ...said, waitNumber })
  events.forEach((date) => Object.assign(date, { ahead }))
  send(draft, "waitlist.joined", aboutWaiting(engine, known, directory, aheadIn(events, now)))
}

/** Books a series as a whole. Someone who's in it keeps the booking they have. */
export async function joinWhole(
  draft: Draft,
  { opened, known: justRead, wanted, readOwn, entering }: Joining
): Promise<LoadedBooking> {
  const { engine } = draft
  const { booker, additionalFields, idempotencyKey, request } = wanted
  const [loaded = notFound("series")] = justRead ? [justRead] : await loadSeries(engine, [opened.loaded.series.id])
  const { series, crowd } = loaded
  const [dates, foundId] = await Promise.all([
    readSeriesDates(engine, loaded, readOwn),
    findInSeries(engine, series.id, booker.userId),
    readNumbers(draft, [booker.userId].filter(isPresent))
  ])
  const place = dates.filter(isBooked).sort((a, b) => Number(isInvited(a)) - Number(isInvited(b)))[0]
  // Dates that were just added get their people a part at a time, so someone's place on them can be missing still.
  const bookingId = place?.booking.id ?? (aheadIn(dates, engine.now).length > 0 ? foundId : null)
  const known = bookingId === null ? null : await loadBooking(engine, bookingId)
  const status = known?.booking.status
  if (known && !stepAgain(known.booking, entering) && series.status === "scheduled") {
    return known
  }
  if (!opened.canBook && status !== "offered") {
    if (!engine.trusted) {
      requireActor(engine)
    }
    refuse(notAllowed)
  }
  const directory = await readDirectory(engine, [...loaded.hostIds, ...dates.flatMap(hostIds)])
  if (known) {
    if (series.status === "cancelled") {
      refuse(cancelledSeries)
    }
    if (additionalFields) {
      changeBooking(draft, known.booking, { additionalFields })
    }
    await joinAgain(draft, known, { directory, entering })
    return known
  }
  const { refusal, waits } = entryToSeries(loaded, dates, engine.now, entering)
  if (refusal) {
    refuse(refusal)
  }
  const ahead = waits ? (crowd?.waiting ?? 0) : 0
  const has = waits ? "waitlisted" : "confirmed"
  const booking = addBooking(draft, {
    ...booker,
    additionalFields,
    idempotencyKey,
    seriesId: series.id,
    status: has
  })
  if (idempotencyKey !== null) {
    claim(draft, bookingModel, [{ field: "idempotencyKey", value: idempotencyKey }])
  }
  const events = addMember(draft, { loaded, dates }, booking, { status: has, takesNumber: !waits })
  const own: LoadedBooking = { booking, events, invitationComment: null }
  if (series.settings.requiresConfirmation && !entering.isForPerson && !waits) {
    askToJoin(draft, loaded, own)
  }
  const details = request === null ? null : { request }
  logSeries(draft, series, waits ? "waitlisted" : "booked", { bookingId: booking.id, details })
  if (waits) {
    // The numbers of a series go up, so this says who came first.
    const waitNumber = series.lastNumber
    changeBooking(draft, booking, { waitNumber })
    for (const date of events) {
      changePlace(draft, date.place, { waitNumber })
      date.ahead = ahead
    }
  }
  sendJoined(draft, { ...own, directory })
  return own
}

const isInvited = ({ place }: BookedEvent) => place.status === "invited"
