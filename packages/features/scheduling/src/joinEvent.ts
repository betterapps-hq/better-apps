// Signing up for an event that's on the calendar.
import type { Where } from "better-apps"
import { isStaff, openEvent, ownPlacesIn } from "./access.js"
import { checkAdditionalFields, keptAdditionalFields } from "./additionalFields.js"
import { aboutNew, placeBooker, readBooker, whoBooks, type BookInput, type NewBooking } from "./booker.js"
import { changeBooking, changePlace, logEvent, makeChange, send, type Draft } from "./change.js"
import { findIn, isPresent, type Engine } from "./engine.js"
import { notFound, SchedulingError } from "./errors.js"
import { requireBooking } from "./getAvailability.js"
import {
  isBooked,
  isMadeByHost,
  loadBooking,
  loadEvent,
  partOfIt,
  readDirectory,
  type BookedEvent,
  type LoadedBooking,
  type LoadedEvent,
  type ReadOwn
} from "./load.js"
import { aboutBooking, statusBefore } from "./messages.js"
import type { Booker } from "./newEvent.js"
import { hasStarted, refuse, whyNotJoin } from "./notice.js"
import { readNumbers } from "./numbers.js"
import { comeIn, hostIds } from "./places.js"
import type { Overlap } from "./records.js"
import { requireStaff, runHook } from "./rules.js"
import { attendeeModel, type AttendeeRow } from "./schema.js"
import { setTimer } from "./timers.js"
import { toEvent } from "./views.js"

/** Reads the places that someone with an account has in some events, by that or by their address. */
const placesOf =
  ({ db }: Engine, { userId, email }: Booker): ReadOwn =>
  async (events) => {
    if (userId === null) {
      return []
    }
    const eventIds = events.map(({ id }) => id)
    const theirs: Where[] = [
      { field: "userId", value: userId },
      ...(email === null ? [] : [{ field: "email", value: email }])
    ]
    const found = await Promise.all(
      theirs.map(async (one) =>
        findIn<AttendeeRow>(db, attendeeModel, "eventId", eventIds, [
          one,
          { field: "role", value: "attendee" },
          { field: "status", operator: "in", value: partOfIt }
        ])
      )
    )
    return found.flat()
  }

/**
 * Reads the places that whoever a booking is for has in some events. A host can have invited someone with an account by
 * their address, so they're found by that too. Someone who books for themselves has to have a verified one.
 */
export const readOwnOf = (
  engine: Engine,
  { person }: Pick<BookInput, "person">,
  booker: Booker,
  orgId: string
): ReadOwn => (person !== undefined || engine.trusted ? placesOf(engine, booker) : ownPlacesIn(engine, orgId))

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

/**
 * Answers someone who books an event they're part of already. Whoever has a place keeps it, and whoever was invited
 * gets theirs, on the same booking.
 */
export async function joinPlace(
  draft: Draft,
  loaded: LoadedEvent,
  { additionalFields }: Pick<NewBooking, "additionalFields">
): Promise<LoadedBooking> {
  const { engine } = draft
  const known = (await loadBooking(engine, loaded.booking?.id ?? "")) ?? notFound("booking")
  const index = known.events.findIndex(({ event }) => event.id === loaded.event.id)
  if (!isBooked(loaded) || index < 0) {
    return notFound("booking")
  }
  const { event, place, booking, hosts } = loaded
  const own: LoadedBooking = {
    ...known,
    booking,
    events: known.events.map((date, at) => (at === index ? loaded : date))
  }
  if (place.status !== "invited") {
    return own
  }
  if (hasStarted(loaded, engine.now)) {
    refuse({ code: "CLOSED", message: "This has already started." })
  }
  if (loaded.crowd.taken >= (event.settings.capacity ?? loaded.crowd.most)) {
    refuse({ code: "FULL", message: "This is full." })
  }
  const before = statusBefore(loaded)
  sayYes(draft, loaded)
  if (additionalFields) {
    changeBooking(draft, booking, { additionalFields })
  }
  const directory = await readDirectory(engine, hostIds({ hosts }))
  send(draft, "booking.confirmed", aboutBooking(engine, own, directory, [{ loaded, before }]))
  return own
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
  const readOwn = readOwnOf(engine, input, wanted.booker, orgId)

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
        return { loaded: await joinPlace(draft, loaded, wanted), overlaps: [] }
      }
      if (!isMadeByHost(event) && event.settings.capacity === null) {
        throw new SchedulingError("CONFLICT", "This time is for one booking. Invite people to it instead.")
      }
      const refusal = whyNotJoin(loaded, { now, isStaff: isByStaff })
      const isLetIn = refusal?.code === "FULL" && allowConflicts && crowd.taken < crowd.most
      if (refusal && !isLetIn) {
        refuse(refusal)
      }
      const booked = placeBooker(draft, loaded, wanted, {
        isNew: false,
        // A host who books for someone else has agreed by doing that.
        isRequest: event.settings.requiresConfirmation && !isForPerson
      })
      setTimer(draft, event)
      const { users } = opened.directory
      const isKnown = hostIds(loaded).every((id) => users.has(id))
      const directory = isKnown ? opened.directory : await readDirectory(engine, hostIds(loaded))
      const { loaded: made, type, data } = aboutNew(engine, booked, directory)
      send(draft, type, data)
      return { loaded: made, overlaps: [] }
    },
    whoBooks(engine, isForPerson)
  )
}
