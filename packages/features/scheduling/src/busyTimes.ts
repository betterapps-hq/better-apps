// When some rooms or other resources can't be used, and why, such as for a calendar with a column for each room.
import { seenEvents } from "./access.js"
import type { BusyTimePage } from "./calls.js"
import type { Config } from "./config.js"
import { decodeCursor, encodeCursor } from "./cursor.js"
import { engineOf, isPresent, orgOf, type Context, type Engine } from "./engine.js"
import { startsFor } from "./filters.js"
import { requireColleagues } from "./freeTimes.js"
import type { Parsed } from "./inputs.js"
import { dayLength } from "./localTime.js"
import type { Range } from "./ranges.js"
import type { ResourceBusyTime } from "./records.js"
import { inTheWayOf, readResourcesByIds, toBusyTimes, type ResourceUse } from "./resourceDays.js"

/** Finds which of the events that use something the caller can see. */
async function readSeen(
  engine: Engine,
  uses: readonly ResourceUse[],
  asked: Range
): Promise<(eventId: string) => boolean> {
  if (engine.trusted) {
    return () => true
  }
  const seen = await seenEvents(
    engine,
    uses.map(({ eventId }) => eventId),
    orgOf(engine.actor),
    startsFor(asked)
  )
  return (eventId) => seen.has(eventId)
}

/**
 * How much time one page covers. The more resources, the less, so no page has more to read than the longest
 * `getAvailability` with as many resources as one event can use.
 */
const daysPerPage = ({ limits }: Config, resources: number): number =>
  Math.ceil((limits.daysPerSearch * limits.resourcesPerEvent) / resources)

export async function listBusyTimes(
  config: Config,
  context: Context,
  { resourceIds, from, to, cursor }: Parsed<"listBusyTimes">
): Promise<BusyTimePage> {
  const engine = engineOf(config, context)
  await requireColleagues(engine, { resourceIds })
  const start = (cursor === undefined ? from : decodeCursor(cursor).time).getTime()
  const end = Math.min(to.getTime(), start + daysPerPage(config, resourceIds.length) * dayLength)
  if (end <= start) {
    return { busyTimes: [], cursor: null }
  }
  const asked = { start, end }
  const resources = await readResourcesByIds(engine, resourceIds, asked)
  const inTheWay = resources.map((days) => inTheWayOf(days, asked)).filter(isPresent)
  const isSeen = await readSeen(
    engine,
    inTheWay.flatMap(({ uses }) => uses),
    asked
  )
  const hide = (busy: ResourceBusyTime): ResourceBusyTime =>
    busy.eventId === null || isSeen(busy.eventId) ? busy : { ...busy, eventId: null, seriesId: null, title: null }
  const busyTimes = inTheWay
    .flatMap((one) => toBusyTimes(one).map((busy) => hide({ resourceId: one.resourceId, ...busy })))
    // What goes on from the page before is on that one.
    .filter(({ startTime }) => cursor === undefined || startTime.getTime() >= start)
    .sort((a, b) => a.startTime.getTime() - b.startTime.getTime())
  return { busyTimes, cursor: end < to.getTime() ? encodeCursor(new Date(end), "") : null }
}
