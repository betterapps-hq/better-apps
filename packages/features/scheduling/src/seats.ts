// Events that several people can book: which there are at a time, and how many can still get in.
import type { Where } from "better-apps"
import { readAlreadyIn } from "./alreadyIn.js"
import { bookingWindow, type Asking } from "./availability.js"
import { findIn, isPresent, listSize, type Engine } from "./engine.js"
import {
  countWhere,
  crowdOf,
  freeOf,
  hasRunOut,
  isIn,
  loadEvent,
  requestIn,
  seatsLeft,
  type HasSeats,
  type LoadedEvent,
  type Placed,
  type ReadOwn
} from "./load.js"
import { pagesOf } from "./pagesOf.js"
import { hostIds } from "./places.js"
import type { Range } from "./ranges.js"
import { readResourceIds } from "./resourceLinks.js"
import { attendeeModel, eventModel, type AttendeeRow, type EventRow } from "./schema.js"

const eventFields = [
  "id",
  "orgId",
  "eventTypeId",
  "status",
  "startTime",
  "endTime",
  "timeZone",
  "settings",
  "createdAt"
] as const satisfies readonly (keyof EventRow)[]
const hostFields = ["eventId", "userId", "answer", "answerBy"] as const satisfies readonly (keyof AttendeeRow)[]

/** An event that isn't for one booking alone. */
export type Shared = {
  event: Pick<EventRow, (typeof eventFields)[number]>
  hostIds: string[]
  /** How many more people can get in. */
  seats: number
  /** The same when a host or manager lets them in past its seats. */
  room: number
}

/** What an event has to have for someone to join it. What's left out doesn't matter to them. */
export type Wanted = {
  /** One of its hosts. */
  hostId?: string | undefined
  /** All of its hosts. */
  hostIds?: readonly string[] | undefined
  /** Everything it uses, such as its room. */
  resourceIds?: readonly string[] | undefined
}

export const hasSame = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((id) => b.includes(id))

/**
 * Whether an event is one that someone wants to join. It's asked when events are looked for, and again of the one they
 * join once it's loaded, since a host can change it in between.
 */
export const isWanted = (
  one: { hostIds: readonly string[]; resourceIds: readonly string[] },
  { hostId, hostIds: all, resourceIds }: Wanted
): boolean =>
  (hostId === undefined || one.hostIds.includes(hostId)) &&
  (all === undefined || hasSame(one.hostIds, all)) &&
  (resourceIds === undefined || hasSame(one.resourceIds, resourceIds))

/**
 * Finds the events of some event types that start in a stretch of time, or at some moments, and that someone wants and
 * several people can book, the first made first. It takes three queries for a month as for a moment, since each finds its
 * rows by event type and start, and one more when it matters what they use.
 */
export async function findShared(
  engine: Engine,
  eventTypeIds: readonly string[],
  time: Range | { starts: readonly number[] },
  wanted: Wanted
): Promise<Shared[]> {
  const { db, now } = engine
  if (eventTypeIds.length === 0) {
    return []
  }
  const inTime: Where[] =
    "starts" in time
      ? [{ field: "startTime", operator: "in", value: time.starts.map((start) => new Date(start)) }]
      : [
          { field: "startTime", operator: "gte", value: new Date(time.start) },
          { field: "startTime", operator: "lt", value: new Date(time.end) }
        ]
  const [events, hosts, counted] = await Promise.all([
    findIn<Shared["event"]>(
      db,
      eventModel,
      "eventTypeId",
      eventTypeIds,
      [...inTime, { field: "status", value: "scheduled" }],
      eventFields
    ),
    findIn<Pick<AttendeeRow, (typeof hostFields)[number]>>(
      db,
      attendeeModel,
      "eventTypeId",
      eventTypeIds,
      [...inTime, { field: "role", value: "host" }, { field: "status", value: "confirmed" }],
      hostFields
    ),
    countWhere(
      engine,
      pagesOf(eventTypeIds, listSize).map((value) => [{ field: "eventTypeId", operator: "in", value }, ...inTime])
    )
  ])
  const hostsOf = new Map<string | null, typeof hosts>()
  for (const host of hosts) {
    hostsOf.set(host.eventId, [...(hostsOf.get(host.eventId) ?? []), host])
  }
  const resourceIdsOf =
    wanted.resourceIds === undefined || events.length === 0
      ? () => []
      : await readResourceIds(
          db,
          "event",
          events.map(({ id }) => id)
        )
  return events
    .flatMap((event): Shared[] => {
      const theirs = hostsOf.get(event.id) ?? []
      // One that nobody answered in time is over, and one that a host wants to move isn't for anyone else.
      const isOpen = !theirs.some((host) => hasRunOut(host, now)) && requestIn(theirs) === null
      const crowd = crowdOf(engine, counted(event.id), null)
      return event.settings.capacity !== null && isOpen
        ? [
            {
              event,
              hostIds: theirs.map(({ userId }) => userId).filter(isPresent),
              seats: seatsLeft({ event, crowd }),
              room: roomIn({ event, crowd }, true)
            }
          ]
        : []
    })
    .filter((one) => isWanted({ hostIds: one.hostIds, resourceIds: resourceIdsOf(one.event.id) }, wanted))
    .sort((a, b) => a.event.createdAt.getTime() - b.event.createdAt.getTime() || (a.event.id < b.event.id ? -1 : 1))
}

/** How many more people can get into an event, or how many a host or manager can let in when it's full. */
export const roomIn = (one: HasSeats, isOver: boolean): number =>
  isOver ? freeOf(one.crowd, one.crowd.most) : seatsLeft(one)

/** Whether someone can still book an event for its own time. */
export function isInWindow({ event }: Pick<Shared, "event">, asking: Asking): boolean {
  const open = bookingWindow(event.settings, event.timeZone, asking)
  const start = event.startTime.getTime()
  return open !== null && start >= open.start && start < open.end
}

/** How many seats a booking takes when it moves: its own, and one for everyone who comes along with it. */
export const seatsToMove = ({ crowd, place }: Pick<LoadedEvent, "crowd" | "place">, isAlone: boolean): number =>
  isAlone ? crowd.taken + Number(place === null || !isIn(place)) : 1

/** Who of the people who come along is already in an event that a booking can move to, and how many seats that saves. */
export type AlreadyThere = {
  isThere: (one: Placed) => boolean
  /** Whether they have a place where the booking comes from, and still have to answer an invitation there. */
  isOnlyInvited: (one: Placed) => boolean
  count: number
}

export async function readAlreadyThere(
  engine: Engine,
  eventIds: readonly string[],
  people: readonly Placed[]
): Promise<(eventId: string) => AlreadyThere> {
  const knownIn = await readAlreadyIn(
    engine,
    eventIds,
    people.map(({ booking }) => booking)
  )
  return (eventId) => {
    const [known, seated] = [knownIn(eventId), knownIn(eventId, ["confirmed", "pending"])]
    const isThere = ({ booking }: Placed) => known.has(booking)
    const hasSeat = ({ booking }: Placed) => seated.has(booking)
    return {
      isThere,
      isOnlyInvited: (one) => isIn(one.place) && isThere(one) && !hasSeat(one),
      count: people.filter((one) => isIn(one.place) && hasSeat(one)).length
    }
  }
}

/**
 * Whether an event that was found is still on at that time, and still what someone wants. Everything about it was read
 * after its number, so a change that comes later is refused.
 */
export const isStillWanted = (loaded: LoadedEvent, start: number, wanted: Wanted): boolean =>
  loaded.event.status === "scheduled" &&
  loaded.event.startTime.getTime() === start &&
  isWanted({ hostIds: hostIds(loaded), resourceIds: loaded.resourceIds }, wanted)

/** Loads an event to join, with who's in it and the place that someone has in it already. `null` when it changed. */
export async function loadShared(
  engine: Engine,
  { event }: Pick<Shared, "event">,
  wanted: Wanted,
  readOwn?: ReadOwn
): Promise<LoadedEvent | null> {
  const loaded = await loadEvent(engine, event.id, readOwn)
  return loaded && isStillWanted(loaded, event.startTime.getTime(), wanted) ? loaded : null
}
