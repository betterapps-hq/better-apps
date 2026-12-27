// What keeps a room from being removed. It's whatever someone can still end up there for: an event type that people can
// book, and every date to come.
import { groupBy, partition } from "es-toolkit"
import type { Moment } from "../lib/dates.ts"
import { roomFilter } from "../locations/roomFilter.ts"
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

interface Asked {
  orgId: string
  roomIds: readonly string[]
}

/** Whether something is in one of the rooms. */
const isIn =
  ({ roomIds }: Asked) =>
  ({ resourceIds }: { resourceIds: readonly string[] }) =>
    resourceIds.some((id) => roomIds.includes(id))

/** Reads what the rooms are named for, with the classes and bookings that repeat there. */
async function readRooms(scheduling: Scheduling, asked: Asked) {
  const list = { orgId: asked.orgId, limit: 100 }
  const [types, archived, series] = await Promise.all([
    everyPage((cursor) => scheduling.listEventTypes({ ...list, cursor })),
    everyPage((cursor) => scheduling.listEventTypes({ ...list, cursor, isArchived: true })),
    everyPage((cursor) => scheduling.listSeries({ ...list, cursor, resourceId: roomFilter(asked.roomIds) }))
  ])
  return {
    types: types.flatMap(({ eventTypes }) => eventTypes).filter(isIn(asked)),
    archived: archived.flatMap(({ eventTypes }) => eventTypes).filter(isIn(asked)),
    series: series.flatMap((page) => page.series).filter(isIn(asked))
  }
}

/** Every date to come in some rooms, the soonest first. */
async function readDates(scheduling: Scheduling, asked: Asked) {
  const pages = await everyPage((cursor) =>
    scheduling.listEvents({ orgId: asked.orgId, limit: 100, cursor, resourceId: roomFilter(asked.roomIds) })
  )
  return pages.flatMap(({ events }) => events).filter(isIn(asked))
}

/** What's still in some rooms: the event types, then the classes, and then the bookings, each the soonest first. */
export async function findRoomUses(scheduling: Scheduling, asked: Asked): Promise<RoomUse[]> {
  if (!asked.roomIds.length) {
    return []
  }
  const [{ types, series }, dates] = await Promise.all([readRooms(scheduling, asked), readDates(scheduling, asked)])
  const rules = new Map(series.map(({ id, recurrence }) => [id, recurrence]))
  const together = groupBy(dates, ({ id, seriesId, booking }) => booking?.id ?? seriesId ?? id)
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
    ...types.map(({ id, title }): RoomUse => ({ kind: "eventType", id, title, guest: null, dates: null })),
    ...classes,
    ...bookings
  ]
}

/**
 * Takes some rooms off what only still names them: an archived event type, and something that repeats of which every
 * date to come is somewhere else. Scheduling keeps a room for those, and nobody can come to it for them.
 */
export async function forgetRooms(scheduling: Scheduling, asked: Asked): Promise<void> {
  if (!asked.roomIds.length) {
    return
  }
  const { archived, series } = await readRooms(scheduling, asked)
  const others = ({ resourceIds }: { resourceIds: readonly string[] }) =>
    resourceIds.filter((id) => !asked.roomIds.includes(id))
  // Nothing changes for anyone who's coming, so nobody hears about it.
  const quietly = { silent: true }
  for (const eventType of archived) {
    await scheduling.updateEventType({ eventTypeId: eventType.id, resourceIds: others(eventType) }, quietly)
  }
  for (const each of series) {
    await scheduling.updateSeries({ seriesId: each.id, resourceIds: others(each) }, quietly)
  }
}
