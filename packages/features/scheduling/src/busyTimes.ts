// When some rooms or other resources can't be used, and why, such as for a calendar with a column for each room.
import { pageCursor } from "better-apps"
import { eventsShownIn } from "./access.js"
import type { BusyTimePage } from "./calls.js"
import type { Config } from "./config.js"
import { engineOf, isPresent, orgOf, unique, type Context, type Engine } from "./engine.js"
import { startsFor } from "./filters.js"
import { requireColleagues } from "./freeTimes.js"
import type { Parsed } from "./inputs.js"
import { dayLength } from "./localTime.js"
import type { Range } from "./ranges.js"
import type { ResourceBusyTime } from "./records.js"
import { inTheWayOf, readResourcesByIds, toBusyTimes, type ResourceUse } from "./resourceDays.js"

/** Finds which of the events that use some resources the caller can be told about. */
async function readShown(
  engine: Engine,
  resourceIds: readonly string[],
  { uses, asked }: { uses: readonly ResourceUse[]; asked: Range }
): Promise<(eventId: string) => boolean> {
  if (engine.trusted) {
    return () => true
  }
  const ids = unique(uses.map(({ eventId }) => eventId))
  const shown = await eventsShownIn(engine, resourceIds, { ids, orgId: orgOf(engine.actor), starts: startsFor(asked) })
  return (eventId) => shown.has(eventId)
}

/**
 * How much time one page covers. The more resources, the less, so no page has more to read than the longest
 * `getAvailability` with as many resources as one event can use.
 */
const daysPerPage = ({ limits }: Config, resources: number): number =>
  Math.ceil((limits.daysPerSearch * limits.resourcesPerEvent) / resources)

/** Its pages are stretches of time, so a cursor says when the next one starts. */
const cursors = pageCursor("scheduling.listBusyTimes", { startTime: { type: "date" } })

export async function listBusyTimes(
  config: Config,
  context: Context,
  { resourceIds, from, to, cursor }: Parsed<"listBusyTimes">
): Promise<BusyTimePage> {
  const engine = engineOf(config, context)
  await requireColleagues(engine, { resourceIds })
  const start = (cursor === undefined ? from : cursors.decode(cursor).startTime).getTime()
  const end = Math.min(to.getTime(), start + daysPerPage(config, resourceIds.length) * dayLength)
  if (end <= start) {
    return { busyTimes: [], cursor: null }
  }
  const asked = { start, end }
  const resources = await readResourcesByIds(engine, resourceIds, asked)
  const inTheWay = resources.map((days) => inTheWayOf(days, asked)).filter(isPresent)
  const uses = inTheWay.flatMap((one) => one.uses)
  const isShown = await readShown(engine, resourceIds, { uses, asked })
  const hide = (busy: ResourceBusyTime): ResourceBusyTime =>
    busy.eventId === null || isShown(busy.eventId) ? busy : { ...busy, eventId: null, title: null }
  const busyTimes = inTheWay
    .flatMap((one) => toBusyTimes(one).map((busy) => hide({ resourceId: one.resourceId, ...busy })))
    // What goes on from the page before is on that one.
    .filter(({ startTime }) => cursor === undefined || startTime.getTime() >= start)
    .sort((a, b) => a.startTime.getTime() - b.startTime.getTime())
  return { busyTimes, cursor: end < to.getTime() ? cursors.encode({ startTime: new Date(end) }) : null }
}
