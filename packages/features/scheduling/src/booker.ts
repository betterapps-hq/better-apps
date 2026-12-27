// Who a booking is for, and what the call that makes one answers.
import { showBooking, standingsIn, withSeries, type OpenBooking } from "./access.js"
import { byStaff, changePlace, claim, logEvent, send, type Draft } from "./change.js"
import { toText } from "./changesIn.js"
import { membersAmong, requireActor, type Engine } from "./engine.js"
import { forbid, refuseInput, SchedulingError, type Issue } from "./errors.js"
import { isNewBooking } from "./filters.js"
import type { Parsed } from "./inputs.js"
import { loadBooking, peopleIn, readDirectory, type BookedEvent, type LoadedBooking, type LoadedEvent } from "./load.js"
import { aboutBooking, aboutConfirmed, aboutWaiting } from "./messages.js"
import { addBooking, toBooker, type Booker } from "./newEvent.js"
import type { Refusal } from "./notice.js"
import { addPlace, holdHosts, holdOf } from "./places.js"
import type { Booking, BookingEvent, BookingStatus, Overlap } from "./records.js"
import { askHosts } from "./requests.js"
import { bookingModel, logModel, type BookingRow, type LogRow } from "./schema.js"

export type Booked = {
  booking: Booking
  events: BookingEvent[]
  /** Opens the booking without an account. `null` when a host or manager booked for someone else. */
  key: string | null
  /** What a host or manager booked over. */
  overlaps: Overlap[]
}

export type BookInput = Parsed<"book">

/** Who it's for: the person a host names, whoever is signed in, or a visitor who types who they are. */
export async function readBooker(engine: Engine, input: BookInput, orgId: string): Promise<Booker> {
  const { person, name, email, timeZone } = input
  const { actor, trusted } = engine
  if (person && (name !== undefined || email !== undefined)) {
    refuseInput("Put the name and address of who it's for in `person`.", ["person"])
  }
  if (person && "name" in person) {
    return { userId: null, name: person.name, email: person.email ?? null, timeZone: timeZone ?? null }
  }
  if (person && orgId === "" && !trusted) {
    forbid("Without an organization, only the app's server can book for someone's account. Use their name instead.")
  }
  if (person && !(await membersAmong(engine, [person.userId], orgId)).has(person.userId)) {
    refuseInput("They have to be a member of the organization. Use their name instead.", ["person", "userId"])
  }
  const userId = person?.userId ?? actor?.userId ?? null
  const isKnown = userId !== null && (person !== undefined || !actor?.anonymous)
  const directory = isKnown ? await readDirectory(engine, [userId]) : null
  if (!isKnown && (name === undefined || email === undefined)) {
    refuseInput("Without an account, a booking needs a name and an email address.", [
      name === undefined ? "name" : "email"
    ])
  }
  const known = userId !== null && directory ? toBooker(directory, userId) : null
  return {
    userId,
    name: name ?? known?.name ?? null,
    email: email ?? known?.email ?? null,
    timeZone: timeZone ?? known?.timeZone ?? null
  }
}

/** What was asked for, as a fingerprint, so a key sent again is known without keeping who it was for. */
export async function fingerprint(engine: Engine, input: BookInput): Promise<string> {
  const { idempotencyKey: _, ...request } = input
  const text = toText({ ...request, userId: engine.actor?.userId ?? null })
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")
}

/** The booking that was already made with an idempotency key, when it's for the same thing. */
export async function findFirst(
  engine: Engine,
  idempotencyKey: string,
  request: string
): Promise<LoadedBooking | null> {
  const { db } = engine
  const booking = await db.findOne<BookingRow>({
    model: bookingModel,
    where: [{ field: "idempotencyKey", value: idempotencyKey }]
  })
  if (!booking) {
    return null
  }
  const [entry, loaded] = await Promise.all([
    db.findOne<LogRow>({
      model: logModel,
      where: [{ field: "bookingId", value: booking.id }, isNewBooking]
    }),
    loadBooking(engine, booking.id)
  ])
  if (entry?.details?.["request"] !== request || !loaded) {
    throw new SchedulingError("CONFLICT", "This idempotency key belongs to another booking.")
  }
  return loaded
}

/** What the call answers. Whoever books for someone else doesn't get the key to it. */
export async function answerWith(
  engine: Engine,
  loaded: LoadedBooking,
  { isForPerson, overlaps = [] }: { isForPerson: boolean; overlaps?: Overlap[] }
): Promise<Booked> {
  const directory = await readDirectory(engine, peopleIn(loaded.events))
  const standings = await standingsIn(engine, loaded.events, directory, { hasKey: !isForPerson })
  const [opened] = await withSeries(engine, [{ ...loaded, directory, standings }], directory)
  const { booking, events } = showBooking(engine, opened!)
  return { booking, events, key: isForPerson && !engine.trusted ? null : loaded.booking.key, overlaps }
}

/** A date that can't be booked: its event, or its start when there's none yet, and what of it isn't free. */
type RefusedDate = Partial<Pick<Issue, "reason">> & { path: readonly string[]; refusal: Refusal }

/** Refuses the whole booking for some of its dates, and says which they are. */
export function refuseDates(engine: Engine, refused: readonly RefusedDate[], isAll: boolean): never {
  const { code, message } = refused[0]!.refusal
  if (code === "FORBIDDEN" && !engine.trusted) {
    requireActor(engine)
  }
  const isSame = refused.every(({ refusal }) => refusal.message === message)
  const others = "Some of these dates can't be booked. Pick the others, or leave these out."
  throw new SchedulingError(code, isAll && isSame ? message : others, {
    issues: refused.map(({ refusal, ...issue }) => ({ message: refusal.message, ...issue }))
  })
}

/** Who books: the app, a host or manager for someone else, or whoever it's for. */
export function whoBooks(engine: Engine, isForPerson: boolean): Draft["by"] {
  const by = byStaff(engine)
  return engine.trusted || isForPerson ? by : { ...by, changedBy: "attendee" }
}

/** What a new booking has. */
export type NewBooking = {
  booker: Booker
  additionalFields: Record<string, unknown> | null
  idempotencyKey: string | null
  /** What was asked for with the `idempotencyKey`, as a fingerprint. */
  request: string | null
}

/** An event that a new booking gets a place in. */
export type NewDate = {
  loaded: LoadedEvent
  /** Whether the event is made for this booking. Otherwise others can be in it. */
  isNew: boolean
  /** Whether a host has to say yes. */
  isRequest: boolean
  /** Whether it's full, and they wait for a place. */
  waits?: boolean
}

/**
 * Makes a booking with a place in one or more events, and asks about all of them at once when a host has to say yes.
 */
export function placeBooker(
  draft: Draft,
  dates: readonly NewDate[],
  { booker, additionalFields, idempotencyKey, request }: NewBooking
): BookedEvent[] {
  const booking = addBooking(draft, { ...booker, additionalFields, idempotencyKey })
  if (idempotencyKey !== null) {
    claim(draft, bookingModel, [{ field: "idempotencyKey", value: idempotencyKey }])
  }
  const details = request === null ? null : { request }
  const placed = dates.map(({ loaded, waits = false, ...how }) => {
    const ahead = waits ? loaded.crowd.waiting : 0
    const status = waits ? "waitlisted" : "confirmed"
    const one = addPlace(draft, loaded, booking, { status, takesNumber: !waits })
    return { ...how, waits, others: how.isNew ? null : holdOf(loaded), loaded: { ...one, ahead } }
  })
  askHosts(
    draft,
    placed.filter(({ isRequest, waits }) => isRequest && !waits)
  )
  for (const { loaded, isRequest, waits } of placed) {
    if (waits) {
      logEvent(draft, loaded.event, "waitlisted", { bookingId: booking.id, details })
      // The numbers of an event go up, so this says who came first.
      changePlace(draft, loaded.place, { waitNumber: loaded.event.lastNumber })
      continue
    }
    if (!isRequest) {
      holdHosts(draft, loaded, "forGood")
    }
    logEvent(draft, loaded.event, "booked", { bookingId: booking.id, details })
  }
  return placed.map(({ loaded }) => loaded)
}

/** Tells the app about a booking that was made. The dates that a host has to confirm, or that are full, are apart. */
export function sendNew(
  draft: Draft,
  events: BookedEvent[],
  directory: OpenBooking["directory"],
  others: readonly BookedEvent[] = []
): LoadedBooking {
  const loaded: LoadedBooking = { booking: events[0]!.booking, events, invitationComment: null }
  const { engine } = draft
  const withStatus = (status: BookingStatus) => events.filter(({ place }) => place.status === status)
  const [asked, confirmed, waiting] = [withStatus("pending"), withStatus("confirmed"), withStatus("waitlisted")]
  if (confirmed.length > 0) {
    const dates = confirmed.map((date) => ({ loaded: date, before: { previousStatus: null } }))
    send(draft, "booking.confirmed", aboutConfirmed(engine, loaded, directory, dates, others))
  }
  if (asked.length > 0) {
    const dates = asked.map((date) => ({ loaded: date, before: {} }))
    send(draft, "booking.requested", aboutBooking(engine, loaded, directory, dates, others))
  }
  if (waiting.length > 0) {
    send(draft, "waitlist.joined", aboutWaiting(engine, loaded, directory, waiting))
  }
  return loaded
}
