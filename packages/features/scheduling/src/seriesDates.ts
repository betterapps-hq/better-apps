// The dates of a series that a call about all of it reaches: every one that's ahead, or those from one of them on.
import type { StandardSchemaV1 } from "better-apps"
import { isStaff } from "./access.js"
import { byStaff, changeEvent, logEvent, send, type Draft } from "./change.js"
import { toJson } from "./config.js"
import { requireActor, type Engine } from "./engine.js"
import { forbid, notFound } from "./errors.js"
import { loadHosts, type HostedEvent, type LoadedSeries } from "./load.js"
import { makeChange } from "./makeChange.js"
import { aboutSeries } from "./messages.js"
import { refuse } from "./notice.js"
import { clearRequest, freeHosts } from "./places.js"
import { runHook } from "./rules.js"
import { eventModel, type EventRow, type SeriesRow } from "./schema.js"
import { openSeries, showSeries, type OpenSeries, type ShownSeries } from "./seriesAccess.js"
import { reachPeople, type Reach } from "./seriesPeople.js"
import type { MissingResource } from "./settleResources.js"
import { setTimer } from "./timers.js"
import { toEndedBy, toSeries } from "./views.js"

type Work<Input, Result> = (draft: Draft, opened: OpenSeries, input: Input) => Promise<Result>

/**
 * Opens a series for its hosts and managers, asks the app's hook, and then works the change out. When something else
 * changed the series or one of its dates meanwhile, it's opened again.
 */
export async function openAndChange<Input extends { seriesId: string }, Result extends object>(
  engine: Engine,
  { name, refusal }: { name: string; refusal: string },
  asked: Input,
  schema: StandardSchemaV1<unknown, Input>,
  work: Work<Input, Result>,
  check?: (asked: Input) => Promise<Input>
): Promise<{ result: Result; series: SeriesRow }> {
  const requireStaff = ({ standing }: OpenSeries) => {
    if (!isStaff(standing)) {
      requireActor(engine)
      forbid(refusal)
    }
  }
  const before = await openSeries(engine, asked.seriesId)
  requireStaff(before)
  const input = await runHook(engine, name, check ? await check(asked) : asked, schema, {
    series: toSeries(before.loaded, before.directory)
  })
  let first: OpenSeries | null = before
  return makeChange(
    engine,
    async (draft) => {
      const opened = first ?? (await openSeries(engine, asked.seriesId))
      first = null
      requireStaff(opened)
      return { result: await work(draft, opened, input), series: opened.loaded.series }
    },
    byStaff(engine)
  )
}

/** Changes a series, and then shows it to whoever did. */
export async function changeOpened<Input extends { seriesId: string }, Result extends object>(
  engine: Engine,
  name: string,
  asked: Input,
  schema: StandardSchemaV1<unknown, Input>,
  work: Work<Input, Result>,
  check?: (asked: Input) => Promise<Input>
): Promise<ShownSeries & Result> {
  const refusal = "Only its hosts and managers can change this series."
  const { result, series } = await openAndChange(engine, { name, refusal }, asked, schema, work, check)
  // What the caller is to it, and how many dates can still be booked, can be something else now.
  const [shown] = await showSeries(engine, series.orgId, [series])
  return { ...shown!, ...result }
}

export type Reached = {
  /** The dates that a call is about, the soonest first. */
  dates: HostedEvent[]
  /** Every date that's still ahead. */
  ahead: HostedEvent[]
  /** The first moment that the rule gives them for. */
  from: Date
}

/** Reads the dates of a series that are ahead, and which of them a call reaches. */
export async function readReached(
  engine: Engine,
  { id }: SeriesRow,
  fromEventId: string | undefined
): Promise<Reached> {
  const { db, now } = engine
  const events = await db.findMany<EventRow>({
    model: eventModel,
    where: [
      { field: "seriesId", value: id },
      { field: "startTime", operator: "gt", value: now }
    ],
    sortBy: [
      { field: "startTime", direction: "asc" },
      { field: "id", direction: "asc" }
    ]
  })
  const ahead = await loadHosts(engine, events)
  if (fromEventId === undefined) {
    // One that starts right now has started.
    return { dates: ahead, ahead, from: new Date(now.getTime() + 1) }
  }
  const first = events.find((event) => event.id === fromEventId)
  if (!first) {
    const where = [
      { field: "id", value: fromEventId },
      { field: "seriesId", value: id }
    ]
    return (await db.findOne({ model: eventModel, where, select: ["id"] }))
      ? refuse({ code: "CLOSED", message: "That date has already started, so it can't be changed." })
      : notFound("event")
  }
  const dates = ahead.filter(({ event }) => event.startTime >= first.startTime)
  return { dates, ahead, from: first.originalStartTime ?? first.startTime }
}

export const isOn = ({ event }: Pick<HostedEvent, "event">): boolean => event.status === "scheduled"

export const newReach = (draft: Draft, { id, bookedAsWhole }: SeriesRow, reason: string | null): Reach => ({
  id: crypto.randomUUID(),
  seriesId: id,
  by: draft.by,
  reason,
  isWhole: bookedAsWhole,
  added: [],
  moved: [],
  isCancelled: false,
  isOver: false,
  waiting: [],
  messages: [],
  // The call's own time is from before someone who made it start over.
  changedAt: new Date().toISOString(),
  after: null,
  ahead: []
})

/** Cancels some dates of a series. The people in them hear it once, after it, from the message about the series. */
export function endDates(draft: Draft, dates: readonly HostedEvent[], reason: string | null): void {
  const { changedBy: endedBy, userId: endedById } = draft.by
  for (const date of dates) {
    changeEvent(draft, date.event, { status: "cancelled", reason, endedBy, endedById })
    clearRequest(draft, date)
    logEvent(draft, date.event, "cancelled")
    setTimer(draft, { event: date.event, series: null })
  }
  freeHosts(draft, dates)
}

type Telling = { loaded: LoadedSeries; directory: OpenSeries["directory"]; reason: string | null }

/** Tells everyone in some dates that they're cancelled, and frees them. */
export async function tellCancelled(
  draft: Draft,
  { loaded, directory, reason }: Telling,
  dates: readonly HostedEvent[],
  {
    waiting,
    isOver
  }: {
    /** Those where whoever booked was picking another time, which is over too. */
    waiting: readonly HostedEvent[]
    /** Whether that leaves nothing ahead. */
    isOver: boolean
  }
): Promise<void> {
  const { eventIds, ...about } = aboutSeries(loaded, dates, directory)
  const endedBy = toEndedBy(directory, null, draft.by.changedBy, draft.by.userId)
  const reach: Reach = {
    ...newReach(draft, loaded.series, reason),
    isCancelled: true,
    isOver,
    waiting: waiting.map(({ event }) => event.id),
    messages: [
      { type: "series.cancelled", eventIds, data: toJson({ ...about, people: [], eventIds, reason, endedBy }) }
    ]
  }
  await reachPeople(draft, reach, loaded, dates)
}

/** Tells the app about dates that a series got. In a series that's booked as a whole, everyone in it has them. */
export async function tellExtended(
  draft: Draft,
  { loaded, directory }: Pick<Telling, "loaded" | "directory">,
  dates: readonly HostedEvent[],
  /** What some of them go without, since it was taken or closed. */
  missingResources: readonly MissingResource[] = []
): Promise<void> {
  if (dates.length === 0) {
    return
  }
  const about = { ...aboutSeries(loaded, dates, directory), missingResources }
  if (loaded.series.bookedAsWhole) {
    const { eventIds } = about
    const reach: Reach = {
      ...newReach(draft, loaded.series, null),
      added: eventIds,
      messages: [{ type: "series.extended", eventIds, data: toJson(about) }]
    }
    await reachPeople(draft, reach, loaded, dates)
  } else {
    send(draft, "series.extended", about)
  }
}
