// Bookings that wait for a host to say yes. One holds everyone's time until its `answerBy`, and is over at that moment.
// Its timer only saves that, unless a change that needs the time gets there first.
import { rowsInTheWay, type HostDays } from "./availability.js"
import { changePlace, makeChange, send, type Draft } from "./change.js"
import { endPlaces, type Ending } from "./endPlaces.js"
import { findIn, isPresent, type Engine } from "./engine.js"
import { loadBooking, loadBookings, peopleIn, readDirectory, type BookedEvent } from "./load.js"
import { minute } from "./localTime.js"
import type { Range } from "./ranges.js"
import { attendeeModel, type AttendeeRow, type EventRow } from "./schema.js"

/** When a request ends by itself: at the start, or sooner when a host has less time to answer. */
function lastMoment({ startTime, settings: { confirmWithin } }: EventRow, now: Date): Date {
  return confirmWithin === null
    ? startTime
    : new Date(Math.min(startTime.getTime(), now.getTime() + confirmWithin * minute))
}

/** Asks a host to confirm someone's place at the time the event has now, and sets the timer that ends it. */
export function askHost(draft: Draft, { event, hosts, place, booking }: BookedEvent): void {
  const answerBy = lastMoment(event, draft.engine.now)
  changePlace(draft, place, { status: "pending", requestId: crypto.randomUUID(), endedBy: null, endedById: null })
  for (const row of [...hosts, place]) {
    changePlace(draft, row, { answerBy })
  }
  send(draft, "request.expire", { bookingId: booking.id }, { availableAt: answerBy, isInternal: true })
}

/** Gives someone their place. */
export function confirmPlace(draft: Draft, { hosts, place }: Pick<BookedEvent, "hosts" | "place">): void {
  changePlace(draft, place, { status: "confirmed", endedBy: null, endedById: null })
  for (const row of [...hosts, place].filter(({ answerBy }) => answerBy !== null)) {
    changePlace(draft, row, { answerBy: null })
  }
}

/** Saves which dates of some bookings ran out, as their timers would, and tells the app. */
async function endRunOut(draft: Draft, bookings: readonly Omit<Ending, "dates">[]): Promise<void> {
  const endings = bookings
    .map((opened) => ({ ...opened, dates: opened.events.filter(({ ranOut }) => ranOut) }))
    .filter(({ dates }) => dates.length > 0)
  if (endings.length > 0) {
    // Nobody did this, whoever makes the change it's part of.
    const byRule: Draft = { ...draft, by: { changedBy: "noAnswer", userId: null } }
    await endPlaces(byRule, endings, { status: "declined", reason: null })
  }
}

/** Runs a request's timer. It does nothing for one that was answered, or that has another time to answer by. */
export async function expireRequest(engine: Engine, { bookingId }: { bookingId: string }): Promise<void> {
  await makeChange(engine, async (draft) => {
    const loaded = await loadBooking(engine, bookingId)
    if (loaded?.events.some(({ ranOut }) => ranOut)) {
      await endRunOut(draft, [{ ...loaded, directory: await readDirectory(engine, peopleIn(loaded.events)) }])
    }
  })
}

/**
 * Ends the requests that ran out and still have some hosts at a time that's taken now, in the same change. A yes that's
 * on its way to one wants that event's next number too, so only one of the two gets through. Returns whether that's
 * enough: when a yes was saved after the hosts' days were read, the time is taken after all, and nothing ends here.
 */
export async function endInTheWay(
  draft: Draft,
  hosts: readonly (HostDays & { userId: string })[],
  time: Range
): Promise<boolean> {
  const { engine } = draft
  const inTheWay = hosts.flatMap(({ ranOut }) => rowsInTheWay(ranOut, time).map(({ eventId }) => eventId))
  if (inTheWay.length === 0) {
    return true
  }
  const places = await findIn<AttendeeRow>(engine.db, attendeeModel, "eventId", inTheWay.filter(isPresent), [
    { field: "bookingId", operator: "ne", value: null }
  ])
  const bookings = await loadBookings(engine, places.map(({ bookingId }) => bookingId).filter(isPresent))
  const events = bookings.flatMap((loaded) => loaded.events)
  const userIds = new Set<string | null>(hosts.map(({ userId }) => userId))
  const isTaken = events.some(
    (loaded) =>
      !loaded.ranOut &&
      rowsInTheWay(
        [...loaded.hosts, loaded.place].filter(({ userId }) => userIds.has(userId)),
        time
      ).length > 0
  )
  if (isTaken) {
    return false
  }
  const directory = await readDirectory(engine, peopleIn(events))
  await endRunOut(
    draft,
    bookings.map((loaded) => ({ ...loaded, directory }))
  )
  return true
}
