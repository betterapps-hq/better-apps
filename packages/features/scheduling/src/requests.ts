// Bookings that wait for a host to say yes. One holds everyone's time until its `answerBy`, and is over at that moment.
// Its timer only saves that, unless a change that needs the time gets there first.
import { busyRange } from "./availability.js"
import {
  byRule,
  changeEvent,
  changePlace,
  logBooking,
  logEvent,
  rowsIn,
  send,
  type Draft,
  type RanOut
} from "./change.js"
import { findIn, groupsOf, isPresent, unique } from "./engine.js"
import { longestBreak, longestEvent } from "./limits.js"
import { loadHosts, notRunOut, type BookedEvent, type HostedEvent, type LoadedBooking } from "./load.js"
import { minute } from "./localTime.js"
import { freeHosts, holdHosts, setPlace, type Hold } from "./places.js"
import { isClear, isWithin, merge, type Range } from "./ranges.js"
import { attendeeModel, eventModel, type AttendeeRow, type EventRow } from "./schema.js"
import { setTimer } from "./timers.js"

/** When a request ends by itself: at the start, or sooner when a host has less time to answer. */
function lastMoment({ startTime, settings: { confirmWithin } }: EventRow, now: Date): Date {
  return confirmWithin === null
    ? startTime
    : new Date(Math.min(startTime.getTime(), now.getTime() + confirmWithin * minute))
}

/** The other dates of a booking. */
export const othersIn = ({ events }: Pick<LoadedBooking, "events">, except: BookedEvent): BookedEvent[] =>
  events.filter((one) => one !== except)

/** A date to ask about, and how long the others in it need its hosts. */
export type Asked = { loaded: BookedEvent; others: Hold }

/**
 * Asks a host to confirm someone's places at the times their events have now, along with the `rest` of the booking's
 * dates that still wait, and sets the timers that end it. The hosts of each keep their time that long, or longer when
 * others in it need them to. Returns every date that's asked about.
 */
export function askHosts(draft: Draft, asked: readonly Asked[], rest: readonly BookedEvent[] = []): BookedEvent[] {
  const requestId = crypto.randomUUID()
  const ends = new Set<number>()
  for (const { loaded, others } of asked) {
    const answerBy = lastMoment(loaded.event, draft.engine.now)
    setPlace(draft, loaded, loaded.place, { status: "pending", requestId, answerBy, endedBy: null, endedById: null })
    holdHosts(draft, loaded, others instanceof Date && others < answerBy ? answerBy : (others ?? answerBy))
    ends.add(answerBy.getTime())
  }
  const waiting = rest.filter(({ place }) => place.status === "pending")
  waiting.forEach(({ place }) => changePlace(draft, place, { requestId }))
  const [first] = asked
  if (!first) {
    return []
  }
  const { booking } = first.loaded
  // Also when no other date waits, since one could be moving right now, and both have to be in one request.
  if (asked.length + rest.length > 1) {
    logBooking(draft, booking, "asked")
  }
  for (const time of ends) {
    const availableAt = new Date(time)
    send(draft, "request.expire", { bookingId: booking.id }, { availableAt, isInternal: true })
  }
  return [...asked.map(({ loaded }) => loaded), ...waiting]
}

/** Gives someone their place. Its hosts keep their time for good then. */
export function confirmPlace(draft: Draft, loaded: BookedEvent): void {
  setPlace(draft, loaded, loaded.place, { status: "confirmed", answerBy: null, endedBy: null, endedById: null })
  holdHosts(draft, loaded, "forGood")
}

/** From the first of some times to the last, which are in order. */
function around(times: readonly Range[]): Range | null {
  const [first, last] = [times[0], times.at(-1)]
  return first && last ? { start: first.start, end: last.end } : null
}

/** A time with the longest break that can be around an event. */
const withBreak = ({ start, end }: Range): Range => ({
  start: start - longestBreak * minute,
  end: end + longestBreak * minute
})

/** Ends events that nobody answered in time, in a change that needs what they hold. */
function endOver(draft: Draft, over: readonly HostedEvent[]): void {
  for (const { event } of over) {
    const { reason, endedBy, endedById } = event
    changeEvent(draft, event, { status: "cancelled", reason, endedBy, endedById })
    logEvent(byRule(draft, "noAnswer"), event, "cancelled")
    setTimer(draft, { event, series: null })
  }
  freeHosts(draft, over)
}

/**
 * Does that by the ids of the events. Returns those that are still on, since someone said yes to them just before. That's
 * read last, or one that ended while this read its hosts would look like one of those.
 */
export async function endUnanswered(draft: Draft, eventIds: readonly string[]): Promise<EventRow[]> {
  const { engine } = draft
  const events = await loadHosts(engine, await findIn<EventRow>(engine.db, eventModel, "id", eventIds))
  endOver(
    draft,
    events.filter(({ hasEnded }) => hasEnded)
  )
  const others = events.filter(({ hasEnded }) => !hasEnded).map(({ event }) => event.id)
  return findIn<EventRow>(engine.db, eventModel, "id", others, [{ field: "status", value: "scheduled" }])
}

/**
 * What nobody answered in time around the times of some people. This change read that along with their days. Only what's
 * further away than those is read now.
 */
async function readRanOut(
  { engine, ranOut }: Draft,
  timesOf: ReadonlyMap<string, readonly Range[]>
): Promise<RanOut[]> {
  const known: RanOut[] = []
  const others: { userId: string; time: Range }[] = []
  for (const [userId, times] of timesOf) {
    const time = around(times)
    const read = ranOut.get(userId)
    if (read && time && isWithin([withBreak(read.time)], time)) {
      known.push(...read.rows)
    } else if (time) {
      others.push({ userId, time })
    }
  }
  const time = around(merge(others.map((one) => one.time)))
  if (!time) {
    return known
  }
  const { start, end } = withBreak(time)
  const found = await findIn<RanOut>(
    engine.db,
    attendeeModel,
    "userId",
    others.map(({ userId }) => userId),
    [
      { field: "startTime", operator: "gte", value: new Date(start - longestEvent * minute) },
      { field: "startTime", operator: "lt", value: new Date(end) },
      { field: "busyTo", operator: "gt", value: new Date(time.start) },
      { field: "answerBy", operator: "lte", value: engine.now }
    ],
    ["id", "userId", "eventId", "busyFrom", "busyTo"]
  )
  return [...known, ...found]
}

/** Whether someone's time is theirs for longer by now than these rows said. */
async function hasMore({ engine }: Draft, rows: readonly RanOut[]): Promise<boolean> {
  const kept = await findIn<Pick<AttendeeRow, "id">>(
    engine.db,
    attendeeModel,
    "id",
    rows.map(({ id }) => id),
    [{ field: "busyTo", operator: "ne", value: null }, ...notRunOut(engine.now)],
    ["id"]
  )
  return kept.length > 0
}

/**
 * Ends the events that nobody answered in time and that still have the time of someone whom this change puts somewhere.
 * Whoever asked for one hears it from their own timer, which is due already. `makeChange` does this for every change.
 *
 * A yes can be on its way, from just before the time was up. When it's saved after this looks, it wants that event's next
 * number too, so only one of the two gets through. When it's saved before, but after this change read when they're busy,
 * this returns `false`, and the change has to be worked out again.
 */
export async function endInTheWay(draft: Draft): Promise<boolean> {
  const { numbered, ranOut } = draft
  // Whoever picks a time themselves doesn't have to be free then. So nobody looked, and nothing counts on it.
  const isLookedAt = ({ userId }: AttendeeRow) => numbered.has(userId ?? "") && ranOut.has(userId ?? "")
  const placed = rowsIn<AttendeeRow>(draft, attendeeModel).filter(isLookedAt)
  const busyOf = new Map(
    Array.from(
      groupsOf(placed, ({ userId }) => userId ?? ""),
      ([userId, rows]): [string, Range[]] => [userId, merge(rows.map(busyRange).filter(isPresent))]
    )
  )
  const rows = await readRanOut(draft, busyOf)
  // What this change does to an event itself comes first.
  const changed = new Set<string | null>(rowsIn<EventRow>(draft, eventModel).map(({ id }) => id))
  const inTheWay = rows.filter((row) => {
    const busy = busyRange(row)
    return busy !== null && !changed.has(row.eventId) && !isClear(busyOf.get(row.userId ?? "") ?? [], busy)
  })
  if (inTheWay.length === 0) {
    return true
  }
  const stillOn = await endUnanswered(draft, unique(inTheWay.map(({ eventId }) => eventId).filter(isPresent)))
  const inThose = inTheWay.filter(({ eventId }) => stillOn.some(({ id }) => id === eventId))
  return !(await hasMore(draft, inThose))
}
