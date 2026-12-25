// Bookings that wait for a host to say yes. One holds everyone's time until its `answerBy`, and is over at that moment.
// Its timer only saves that, unless a change that needs the time gets there first.
import { rowsInTheWay, type HostDays } from "./availability.js"
import { byRule, changeEvent, changePlace, logBooking, logEvent, send, type Draft } from "./change.js"
import { findIn, isPresent } from "./engine.js"
import { loadHosts, type BookedEvent, type HostedEvent, type LoadedBooking } from "./load.js"
import { minute } from "./localTime.js"
import { freeHosts, holdHosts, setPlace, type Hold } from "./places.js"
import type { Range } from "./ranges.js"
import { eventModel, type EventRow } from "./schema.js"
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
 * Ends the events that nobody answered in time and that still have some hosts at times that are taken now, in the same
 * change. Whoever asked for one hears it from their own timer, which is due already. A yes that's on its way wants that
 * event's next number too, so only one of the two gets through. Returns whether that's enough: when a yes was saved
 * after the hosts' days were read, the time is taken after all, and nothing ends here.
 */
export async function endInTheWay(
  draft: Draft,
  hosts: readonly (HostDays & { userId: string })[],
  times: readonly Range[]
): Promise<boolean> {
  const { engine } = draft
  const inTheWay = hosts.flatMap(({ ranOut }) =>
    times.flatMap((time) => rowsInTheWay(ranOut, time).map(({ eventId }) => eventId))
  )
  if (inTheWay.length === 0) {
    return true
  }
  const rows = await findIn<EventRow>(engine.db, eventModel, "id", inTheWay.filter(isPresent))
  const events = await loadHosts(engine, rows)
  const userIds = new Set<string | null>(hosts.map(({ userId }) => userId))
  const isTaken = events.some(
    (loaded) =>
      !loaded.hasEnded &&
      times.some(
        (time) =>
          rowsInTheWay(
            loaded.hosts.filter(({ userId }) => userIds.has(userId)),
            time
          ).length > 0
      )
  )
  if (isTaken) {
    return false
  }
  endOver(
    draft,
    events.filter(({ hasEnded }) => hasEnded)
  )
  return true
}
