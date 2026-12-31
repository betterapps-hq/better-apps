// What keeps a room from being removed. It's whatever someone can still end up there for: an event type that people can
// book, and every date to come.
import { groupBy, partition } from "@buildkitgg/typescript-utils"
import type { Moment } from "../lib/dates.ts"
import { everyPage } from "./everyPage.ts"
import type { ReadApi } from "./locations.ts"

type Scheduling = Awaited<ReturnType<ReadApi>>["scheduling"]

/** Something that needs another room first. */
export interface RoomUse {
  kind: "eventType" | "class" | "booking"
  /** What its page goes by. */
  id: string
  /** Such as "Beginner guitar". */
  title: string
  /** Who booked it. */
  guest: string | null
  /** Its dates to come that are in the room. An event type has none of its own. */
  dates: RoomDates | null
}

export interface RoomDates {
  count: number
  /** The soonest one's id. */
  eventId: string
  first: Moment
  last: Moment
  timeZone: string
  /** The rule it repeats by, while the room is the one for all of its dates. */
  recurrence: string | null
}

/** What's still in some rooms: the event types, then the classes, and then the bookings, each the soonest first. */
export async function findRoomUses(
  scheduling: Scheduling,
  { orgId, roomIds }: { orgId: string; roomIds: readonly string[] }
): Promise<RoomUse[]> {
  if (!roomIds.length) {
    return []
  }
  const list = { orgId, resourceId: roomIds, limit: 100 }
  const [types, series, dates] = await Promise.all([
    everyPage((cursor) => scheduling.listEventTypes({ ...list, cursor })),
    everyPage((cursor) => scheduling.listSeries({ ...list, cursor })),
    everyPage((cursor) => scheduling.listEvents({ ...list, cursor }))
  ])
  const rules = new Map(series.flatMap((page) => page.series).map(({ id, recurrence }) => [id, recurrence]))
  const events = dates.flatMap((page) => page.events)
  const together = groupBy(events, ({ id, seriesId, booking }) => booking?.id ?? seriesId ?? id)
  const uses = Object.entries(together).map(([id, own]): RoomUse => {
    const [{ id: eventId, title, seriesId, booking, startTime, timeZone }] = own
    return {
      kind: booking ? "booking" : "class",
      id,
      title,
      guest: booking?.name ?? null,
      dates: {
        count: own.length,
        eventId,
        first: startTime,
        last: own.at(-1)!.startTime,
        timeZone,
        recurrence: (seriesId && rules.get(seriesId)) ?? null
      }
    }
  })
  const [bookings, classes] = partition(uses, ({ kind }) => kind === "booking")
  return [
    ...types
      .flatMap(({ eventTypes }) => eventTypes)
      .map(({ id, title }): RoomUse => ({ kind: "eventType", id, title, guest: null, dates: null })),
    ...classes,
    ...bookings
  ]
}
