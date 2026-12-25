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

/**
 * Finds the events of some event types that start in a stretch of time, or at some moments, and that several people can
 * book, the first made first. It takes three queries for a month as for a moment, since each finds its rows by event type and start.
 */
export async function findShared(
  engine: Engine,
  eventTypeIds: readonly string[],
  time: Range | { starts: readonly number[] }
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
    .sort((a, b) => a.event.createdAt.getTime() - b.event.createdAt.getTime() || (a.event.id < b.event.id ? -1 : 1))
}

/** Leaves out the events that use anything else than these resources, when someone says which. */
export async function usingOnly(
  { db }: Engine,
  shared: readonly Shared[],
  resourceIds: readonly string[] | undefined
): Promise<readonly Shared[]> {
  if (resourceIds === undefined || shared.length === 0) {
    return shared
  }
  const idsOf = await readResourceIds(
    db,
    "event",
    shared.map(({ event }) => event.id)
  )
  return shared.filter(({ event }) => idsOf(event.id).join() === resourceIds.join())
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

export const hasSameHosts = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((userId) => b.includes(userId))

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

/** Loads an event to join, with who's in it read after its number, and the place that someone has in it already. */
export async function loadShared(
  engine: Engine,
  { event }: Pick<Shared, "event">,
  readOwn?: ReadOwn
): Promise<LoadedEvent | null> {
  const loaded = await loadEvent(engine, event.id, readOwn)
  const isSame = loaded?.event.startTime.getTime() === event.startTime.getTime()
  return loaded && isSame && loaded.event.status === "scheduled" ? loaded : null
}
