// Signing up for an event that's on the calendar.
import { isStaff, openEvent, ownPlacesIn } from "./access.js"
import { checkAdditionalFields, keptAdditionalFields } from "./additionalFields.js"
import { placesOfOne } from "./alreadyIn.js"
import { placeBooker, readBooker, sendNew, whoBooks, type BookInput, type NewBooking } from "./booker.js"
import { changeBooking, changePlace, logEvent, makeChange, send, type Draft } from "./change.js"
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
import { aboutBooking, statusBefore } from "./messages.js"
import { hasStarted, refuse, whyNotJoin, type Refusal } from "./notice.js"
import { readNumbers } from "./numbers.js"
import { comeIn, hostIds } from "./places.js"
import type { Overlap } from "./records.js"
import { requireStaff, runHook } from "./rules.js"
import { setTimer } from "./timers.js"
import { toEvent } from "./views.js"

/** Reads the places that whoever a booking is for has in some events, by their account or their address. */
export const readOwnOf = (
  engine: Engine,
  { person }: Pick<BookInput, "person">,
  { userId, orgId }: { userId: string | null; orgId: string }
): ReadOwn => (person !== undefined || engine.trusted ? placesOfOne(engine, userId) : ownPlacesIn(engine, orgId))

/** Gives someone who was invited their place, since booking is a yes too. */
export function sayYes(draft: Draft, loaded: BookedEvent): void {
  const { event, place, booking } = loaded
  comeIn(draft, loaded)
  changePlace(draft, place, {
    answer: "yes",
    comment: null,
    answeredAt: draft.engine.now,
    proposedStartTime: null,
    proposedEndTime: null
  })
  logEvent(draft, event, "answered", { bookingId: booking.id })
}

/** Hosts and managers can let someone in after it started, and past its seats when they ask for that. */
export type LettingIn = { isByStaff: boolean; allowConflicts?: boolean | undefined }

/** Why someone who was invited can't get their place any more, or `null` when they can. */
export function whyNotCome(
  { event, crowd }: LoadedEvent,
  now: Date,
  { isByStaff, allowConflicts = false }: LettingIn
): Refusal | null {
  if (!isByStaff && hasStarted({ event }, now)) {
    return { code: "CLOSED", message: "This has already started." }
  }
  const most = allowConflicts ? crowd.most : (event.settings.capacity ?? crowd.most)
  return crowd.taken >= most ? { code: "FULL", message: "This is full." } : null
}

/**
 * Answers someone who books events that one of their bookings is part of already. Where they have a place they keep it,
 * and where they were invited they get theirs, on the same booking.
 */
export async function joinPlaces(
  draft: Draft,
  dates: readonly LoadedEvent[],
  { additionalFields }: Pick<NewBooking, "additionalFields">,
  lettingIn: LettingIn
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
  const invited = events.filter((loaded) => joined.has(loaded.event.id) && loaded.place.status === "invited")
  if (invited.length === 0) {
    return own
  }
  const refusal = invited.map((loaded) => whyNotCome(loaded, engine.now, lettingIn)).find(isPresent)
  if (refusal) {
    refuse(refusal)
  }
  const about = invited.map((loaded) => ({ loaded, before: statusBefore(loaded) }))
  invited.forEach((loaded) => sayYes(draft, loaded))
  if (additionalFields) {
    changeBooking(draft, booking, { additionalFields })
  }
  const directory = await readDirectory(engine, invited.flatMap(hostIds))
  send(draft, "booking.confirmed", aboutBooking(engine, own, directory, about))
  return own
}

/** Gives someone who books their place on each date they were invited to, on the bookings they have for them. */
export async function answerInvited(
  draft: Draft,
  dates: readonly BookedEvent[],
  wanted: Pick<NewBooking, "additionalFields">,
  lettingIn: LettingIn
): Promise<LoadedBooking[]> {
  const invited = dates.filter(({ place }) => place.status === "invited")
  const answered: LoadedBooking[] = []
  for (const bookingId of unique(invited.map(({ booking }) => booking.id))) {
    const theirs = invited.filter(({ booking }) => booking.id === bookingId)
    answered.push(await joinPlaces(draft, theirs, wanted, lettingIn))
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
    throw new SchedulingError("CONFLICT", "This class is booked as a whole. Book it with its `seriesId`.")
  }
  requireStaff(isByStaff || !isForPerson, "Only a host or manager can book for someone else.")
  requireStaff(isByStaff || !asked.allowConflicts, "Only a host or manager can add someone when it's full.")
  const checked = await checkAdditionalFields(config, asked)
  const input = await runHook<BookInput>(engine, "book", checked, config.inputs.book, {
    event: toEvent(opened.loaded, opened.directory)
  })
  const { startTime, allowConflicts = false } = input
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
  // Very many people can sign up at the same moment, so each try reads as little as it can.
  return makeChange(
    engine,
    async (draft) => {
      const again = isRetry ? await readFirst() : null
      isRetry = true
      if (again) {
        return { loaded: again, overlaps: [] }
      }
      const [loaded] = await Promise.all([
        loadEvent(engine, eventId, readOwn),
        readNumbers(draft, [userId].filter(isPresent))
      ])
      if (!loaded) {
        return notFound("event")
      }
      const { event, crowd, place } = loaded
      const isOn = event.status === "scheduled"
      if (startTime && place?.status !== "confirmed" && startTime.getTime() !== event.startTime.getTime()) {
        throw new SchedulingError("CONFLICT", "This was moved to another time. Look at it again, then book.")
      }
      if (place && isOn) {
        return { loaded: await joinPlaces(draft, [loaded], wanted, { isByStaff, allowConflicts }), overlaps: [] }
      }
      if (!isMadeByHost(event) && event.settings.capacity === null) {
        throw new SchedulingError("CONFLICT", "This time is for one booking. Invite people to it instead.")
      }
      const refusal = whyNotJoin(loaded, { now, isStaff: isByStaff })
      const isLetIn = refusal?.code === "FULL" && allowConflicts && crowd.taken < crowd.most
      if (refusal && !isLetIn) {
        refuse(refusal)
      }
      // A host who books for someone else has agreed by doing that.
      const isRequest = event.settings.requiresConfirmation && !isForPerson
      const booked = placeBooker(draft, [{ loaded, isNew: false, isRequest }], wanted)
      setTimer(draft, event)
      const { users } = opened.directory
      const isKnown = hostIds(loaded).every((id) => users.has(id))
      const directory = isKnown ? opened.directory : await readDirectory(engine, hostIds(loaded))
      return { loaded: sendNew(draft, booked, directory), overlaps: [] }
    },
    whoBooks(engine, isForPerson)
  )
}
