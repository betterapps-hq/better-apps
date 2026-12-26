// Signing up for an event that's on the calendar.
import { isStaff, openEvent, ownPlacesIn } from "./access.js"
import { checkAdditionalFields, keptAdditionalFields } from "./additionalFields.js"
import { placesOfOne } from "./alreadyIn.js"
import { stepAgain } from "./answerStep.js"
import { placeBooker, readBooker, sendNew, whoBooks, type BookInput, type NewBooking } from "./booker.js"
import { changeBooking, changePlace, logEvent, send, type Draft } from "./change.js"
import { isPresent, unique, type Engine } from "./engine.js"
import { notFound, SchedulingError } from "./errors.js"
import { requireBooking } from "./getAvailability.js"
import {
  isBooked,
  isInWhole,
  isMadeByHost,
  loadBooking,
  loadEvent,
  readDirectory,
  type BookedEvent,
  type LoadedBooking,
  type LoadedEvent,
  type ReadOwn
} from "./load.js"
import { makeChange } from "./makeChange.js"
import { aboutConfirmed, aboutWaiting, statusBefore } from "./messages.js"
import { entryTo, refuse, whyNotCome, wholeOnly, type Entering, type Entry } from "./notice.js"
import { readNumbers } from "./numbers.js"
import { comeIn, hostIds, setPlace } from "./places.js"
import type { Overlap } from "./records.js"
import { requireStaff, runHook } from "./rules.js"
import { setTimer } from "./timers.js"
import { toEvent } from "./views.js"
import { givePlaces } from "./waitlist.js"

/** Whether a booking is for the caller, and not for someone that a host or the app's hook named. */
const isForCaller = ({ trusted }: Engine, { person }: Pick<BookInput, "person">): boolean =>
  person === undefined && !trusted

/** Reads the places that whoever a booking is for has in some events, by their account or their address. */
export const readOwnOf = (
  engine: Engine,
  input: Pick<BookInput, "person">,
  { userId, orgId }: { userId: string | null; orgId: string }
): ReadOwn => (isForCaller(engine, input) ? ownPlacesIn(engine, orgId) : placesOfOne(engine, userId))

/** What booking says for someone who was asked to come. */
const plainYes = { answer: "yes", comment: null, proposedStartTime: null, proposedEndTime: null } as const

/** Gives someone who was invited their place, since booking is a yes too. */
export function sayYes(draft: Draft, loaded: BookedEvent): void {
  const { event, place, booking } = loaded
  comeIn(draft, loaded)
  changePlace(draft, place, { ...plainYes, answeredAt: draft.engine.now })
  logEvent(draft, event, "answered", { bookingId: booking.id })
}

/** Puts someone who was invited to what's full on its waitlist. */
function waitFor(draft: Draft, loaded: BookedEvent): void {
  const { event, crowd, place, booking } = loaded
  loaded.ahead = crowd.waiting
  setPlace(draft, loaded, place, { ...plainYes, answeredAt: draft.engine.now, status: "waitlisted" })
  logEvent(draft, event, "answered", { bookingId: booking.id })
  changePlace(draft, place, { waitNumber: event.lastNumber })
}

/** What booking an event again does for someone who's part of it: nothing, when they have their place already. */
export function entryAgain(loaded: BookedEvent, now: Date, entering: Entering): Entry | null {
  const step = stepAgain(loaded.place, entering)
  if (step === "comeIn") {
    return entryTo(loaded, now, entering)
  }
  // A place that's held for them is a seat they have.
  const isTheirs = loaded.place.status === "offered"
  return step && { refusal: isTheirs ? null : whyNotCome(loaded, now, entering), waits: false }
}

/**
 * Answers someone who books events that one of their bookings is part of already. Where they have a place they keep it.
 * Where they were invited, or have one held from the waitlist, they get theirs, on the same booking.
 */
export async function joinPlaces(
  draft: Draft,
  dates: readonly LoadedEvent[],
  { additionalFields }: Pick<NewBooking, "additionalFields">,
  entering: Entering
): Promise<LoadedBooking> {
  const { engine } = draft
  const joined = new Map(dates.filter(isBooked).map((loaded) => [loaded.event.id, loaded]))
  const [first] = joined.values()
  const known = first && (await loadBooking(engine, first.booking.id))
  if (!known) {
    return notFound("booking")
  }
  const { booking } = first
  const events = known.events.map((loaded) => joined.get(loaded.event.id) ?? loaded)
  const own: LoadedBooking = { ...known, booking, events }
  const entries = events
    .filter((loaded) => joined.has(loaded.event.id))
    .flatMap((loaded) => {
      const entry = entryAgain(loaded, engine.now, entering)
      return entry ? [{ loaded, isInvited: loaded.place.status === "invited", ...entry }] : []
    })
  if (entries.length === 0) {
    return own
  }
  const refusal = entries.map((one) => one.refusal).find(isPresent)
  if (refusal) {
    refuse(refusal)
  }
  if (additionalFields) {
    changeBooking(draft, booking, { additionalFields })
  }
  const directory = await readDirectory(
    engine,
    entries.flatMap(({ loaded }) => hostIds(loaded))
  )
  const waiting = entries.filter(({ waits }) => waits).map(({ loaded }) => loaded)
  const invited = entries.filter(({ isInvited, waits }) => isInvited && !waits).map(({ loaded }) => loaded)
  const about = invited.map((loaded) => ({ loaded, before: statusBefore(loaded) }))
  invited.forEach((loaded) => sayYes(draft, loaded))
  if (invited.length > 0) {
    send(draft, "booking.confirmed", aboutConfirmed(engine, own, directory, about))
  }
  if (waiting.length > 0) {
    waiting.forEach((loaded) => waitFor(draft, loaded))
    send(draft, "waitlist.joined", aboutWaiting(engine, own, directory, waiting))
  }
  const held = entries.filter(({ isInvited }) => !isInvited).map(({ loaded }) => loaded)
  if (held.length > 0) {
    await readNumbers(draft, [booking.userId].filter(isPresent))
    const said = { ...plainYes, answeredAt: engine.now }
    givePlaces(draft, own, directory, held, { isAgreed: entering.isForPerson || entering.allowConflicts, said })
  }
  return own
}

/** Gives someone who books their place on each date that waits for their yes, on the bookings they have for them. */
export async function answerInvited(
  draft: Draft,
  dates: readonly BookedEvent[],
  wanted: Pick<NewBooking, "additionalFields">,
  entering: Entering
): Promise<LoadedBooking[]> {
  const asked = dates.filter((loaded) => entryAgain(loaded, draft.engine.now, entering) !== null)
  const answered: LoadedBooking[] = []
  for (const bookingId of unique(asked.map(({ booking }) => booking.id))) {
    const theirs = asked.filter(({ booking }) => booking.id === bookingId)
    answered.push(await joinPlaces(draft, theirs, wanted, entering))
  }
  return answered
}

export async function joinEvent(
  engine: Engine,
  asked: BookInput & { eventId: string },
  { readFirst, request }: { readFirst: () => Promise<LoadedBooking | null>; request: string | null }
): Promise<{ loaded: LoadedBooking; overlaps: Overlap[] }> {
  const { config, now } = engine
  const { eventId } = asked
  const isForPerson = asked.person !== undefined
  const opened = await openEvent(engine, eventId)
  const isByStaff = isStaff(opened.standing)
  requireBooking(engine, opened)
  if (isInWhole(opened.loaded)) {
    refuse(wholeOnly)
  }
  requireStaff(isByStaff || !isForPerson, "Only a host or manager can book for someone else.")
  requireStaff(isByStaff || !asked.allowConflicts, "Only a host or manager can add someone when it's full.")
  const checked = await checkAdditionalFields(config, asked)
  const input = await runHook<BookInput>(engine, "book", checked, config.inputs.book, {
    event: toEvent(opened.loaded, opened.directory)
  })
  const { startTime, allowConflicts = false, waitlist = false } = input
  const entering = { isByStaff, allowConflicts, waitlist, isForPerson }
  const { orgId } = opened.loaded.event
  const wanted: NewBooking = {
    booker: await readBooker(engine, input, orgId),
    additionalFields: keptAdditionalFields(config, input.additionalFields),
    idempotencyKey: input.idempotencyKey ?? null,
    request
  }
  const { userId } = wanted.booker
  const readOwn = readOwnOf(engine, input, { userId, orgId })

  let isRetry = false
  // It was just read with the caller's own place, so the first try goes by that when it's for them. When something
  // changed since, it isn't saved.
  let first = isForCaller(engine, input) ? opened.loaded : null
  // Very many people can sign up at the same moment, so each try reads as little as it can.
  return makeChange(
    engine,
    async (draft) => {
      const again = isRetry ? await readFirst() : null
      isRetry = true
      if (again) {
        return { loaded: again, overlaps: [] }
      }
      const known = first
      first = null
      const [loaded] = await Promise.all([
        known ?? loadEvent(engine, eventId, readOwn),
        readNumbers(draft, [userId].filter(isPresent))
      ])
      if (!loaded) {
        return notFound("event")
      }
      const { event, place } = loaded
      const isOn = event.status === "scheduled"
      if (startTime && place?.status !== "confirmed" && startTime.getTime() !== event.startTime.getTime()) {
        throw new SchedulingError("CONFLICT", "This was moved to another time. Look at it again, then book.")
      }
      if (place && isOn) {
        return { loaded: await joinPlaces(draft, [loaded], wanted, entering), overlaps: [] }
      }
      if (!isMadeByHost(event) && event.settings.capacity === null) {
        throw new SchedulingError("CONFLICT", "This time is for one booking. Invite people to it instead.")
      }
      const { refusal, waits } = entryTo(loaded, now, entering)
      if (refusal) {
        refuse(refusal)
      }
      // A host who books for someone else has agreed by doing that.
      const isRequest = event.settings.requiresConfirmation && !isForPerson
      const booked = placeBooker(draft, [{ loaded, isNew: false, isRequest, waits }], wanted)
      setTimer(draft, loaded)
      const { users } = opened.directory
      const isKnown = hostIds(loaded).every((id) => users.has(id))
      const directory = isKnown ? opened.directory : await readDirectory(engine, hostIds(loaded))
      return { loaded: sendNew(draft, booked, directory), overlaps: [] }
    },
    whoBooks(engine, isForPerson)
  )
}
