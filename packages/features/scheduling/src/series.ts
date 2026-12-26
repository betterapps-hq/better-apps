// The dates of a series: the first ones when it's made, and the ones that are added as time passes.
import { changeSeries, create, logSeries, send, type Draft } from "./change.js"
import { membersAmong, unique, type Engine } from "./engine.js"
import { refuseInput } from "./errors.js"
import { setSeriesResources } from "./eventResources.js"
import { emptyCrowd, loadSeries, readDirectory, type LoadedEvent, type LoadedSeries } from "./load.js"
import { addDays, asPicked, dateAt, localTimeAt, minute } from "./localTime.js"
import { makeChange } from "./makeChange.js"
import { addEvent } from "./newEvent.js"
import { readNumbers } from "./numbers.js"
import { overlaps } from "./ranges.js"
import type { Overlap } from "./records.js"
import { hasNoEnd, plannedDates, readRule, writeRule, type Planned } from "./recurrence.js"
import {
  eventModel,
  seriesHostModel,
  seriesModel,
  type EventRow,
  type SeriesHostRow,
  type SeriesRow
} from "./schema.js"
import { tellExtended } from "./seriesDates.js"
import { settleResources } from "./settleResources.js"
import { lastToPlan, setSeriesTimer, settleSeries } from "./settleSeries.js"
import { setTimer } from "./timers.js"

/** What a series is made from. Its first date starts at `startTime`. */
type NewSeries = Pick<
  SeriesRow,
  | "orgId"
  | "eventTypeId"
  | "title"
  | "description"
  | "timeZone"
  | "bookedAsWhole"
  | "settings"
  | "metadata"
  | "createdBy"
> & { recurrence: string; startTime: Date; excludedDates: string[] | null }

/** The last day that a series with no end has on the calendar now. */
export const horizonOf = ({ config, now }: Engine, timeZone: string) =>
  addDays(dateAt(now.getTime(), timeZone), config.limits.daysPlannedAhead)

/** Works out a series and its first dates from what someone typed, or refuses a rule that doesn't fit. */
export function planSeries(engine: Engine, { recurrence, startTime, excludedDates, ...fields }: NewSeries) {
  const read = readRule(recurrence)
  if ("problem" in read) {
    return refuseInput(read.problem, ["recurrence"])
  }
  const { timeZone } = fields
  const { datesPerSeries, daysPlannedAhead } = engine.config.limits
  const localStart = localTimeAt(startTime, timeZone)
  if (excludedDates?.includes(localStart.slice(0, 10))) {
    return refuseInput("The first date can't be left out. Start on a later one.", ["excludedDates"])
  }
  const repeat = { recurrence: writeRule(read.rule), startTime: localStart, timeZone, excludedDates }
  const [first] = plannedDates(repeat, { most: 1 })
  if (!first || first.date !== repeat.startTime.slice(0, 10)) {
    return refuseInput("The `recurrence` has to include the day of the `startTime`.", ["recurrence"])
  }
  // One that starts later than that has its first date only, until the next one comes near.
  const to = [horizonOf(engine, timeZone), first.date].sort()[1]
  const found = hasNoEnd(repeat.recurrence)
    ? plannedDates(repeat, { to, most: daysPlannedAhead + 1 })
    : plannedDates(repeat, { most: datesPerSeries + 1 })
  const planned = found.map((one) => ({ ...one, startTime: asPicked(one.startTime, startTime, timeZone) }))
  if (!hasNoEnd(repeat.recurrence) && planned.length > datesPerSeries) {
    refuseInput(`A series that ends can have up to ${datesPerSeries} dates.`, ["recurrence"])
  }
  const last = planned.at(-1) ?? first
  const firstStartTime = asPicked(first.startTime, startTime, timeZone)
  const series: SeriesRow = {
    id: crypto.randomUUID(),
    ...fields,
    ...repeat,
    status: "scheduled",
    plannedUntil: last.date,
    firstStartTime,
    lastStartTime: last.startTime,
    nextDueAt: null,
    lastNumber: 0,
    createdAt: engine.now,
    updatedAt: engine.now
  }
  return { series, planned }
}

/** Says who gets the new dates of a series. */
export function addSeriesHosts(draft: Draft, seriesId: string, hostIds: readonly string[]): void {
  for (const userId of hostIds) {
    const createdAt = draft.engine.now
    create<SeriesHostRow>(draft, seriesHostModel, { id: crypto.randomUUID(), seriesId, userId, createdAt })
  }
}

/** Puts dates of a series on the calendar, after the ones it has. Each is an event with the series' own settings. */
export function addDates(
  draft: Draft,
  loaded: LoadedSeries,
  planned: readonly Planned[],
  { hostIds, lastPosition }: { hostIds: readonly string[]; lastPosition: number }
): LoadedEvent[] {
  const { id: seriesId, settings, ...series } = loaded.series
  const { durationMinutes, ...own } = settings
  const { orgId, eventTypeId, title, description, timeZone, metadata, createdBy } = series
  return planned.map(({ startTime }, index) => {
    const date = addEvent(
      draft,
      {
        orgId,
        eventTypeId,
        title,
        description,
        timeZone,
        metadata,
        createdBy,
        settings: own,
        startTime,
        endTime: new Date(startTime.getTime() + durationMinutes * minute),
        seriesId,
        position: lastPosition + index + 1,
        originalStartTime: startTime
      },
      { hostIds, resourceIds: loaded.resourceIds, series: loaded }
    )
    setTimer(draft, date)
    return date
  })
}

/** Who hosts something new, and what it uses. */
type Uses = { hostIds: readonly string[]; resourceIds: readonly string[] }

/** A series that nobody is in yet. */
export const newSeries = ({ config }: Engine, series: SeriesRow, { hostIds, resourceIds }: Uses): LoadedSeries => ({
  series,
  hostIds: [...hostIds],
  resourceIds: [...resourceIds],
  crowd: series.bookedAsWhole ? emptyCrowd(config.limits.peoplePerEvent) : null
})

/** Puts a series with its first dates on the calendar. The numbers of its hosts have to be read before. */
export async function addSeries(
  draft: Draft,
  { series, planned }: ReturnType<typeof planSeries>,
  { hostIds, resourceIds }: Uses
): Promise<{ loaded: LoadedSeries; dates: LoadedEvent[] }> {
  // Each try makes its own copy, since a change to it is only saved with the try that gets through.
  const row = create(draft, seriesModel, { ...series })
  const loaded = newSeries(draft.engine, row, { hostIds, resourceIds: [] })
  addSeriesHosts(draft, series.id, hostIds)
  await setSeriesResources(draft, loaded, resourceIds)
  const dates = addDates(draft, loaded, planned, { hostIds, lastPosition: 0 })
  setSeriesTimer(draft, loaded.series)
  return { loaded, dates }
}

/** The highest place that a date of a series has in it. */
export async function readLastPosition({ db }: Engine, seriesId: string): Promise<number> {
  const [last] = await db.findMany<Pick<EventRow, "position">>({
    model: eventModel,
    where: [{ field: "seriesId", value: seriesId }],
    sortBy: { field: "position", direction: "desc" },
    limit: 1,
    select: ["position"]
  })
  return last?.position ?? 0
}

/** Adds the next dates of a series that goes on, closes its waitlist when that's due, and sets the next timer. */
export async function runSeriesTimer(
  engine: Engine,
  { seriesId, dueAt }: { seriesId: string; dueAt: string }
): Promise<void> {
  await makeChange(engine, async (draft) => {
    const [loaded] = await loadSeries(engine, [seriesId])
    if (loaded?.series.nextDueAt?.getTime() !== new Date(dueAt).getTime()) {
      return
    }
    const { series, crowd } = loaded
    const { plannedUntil: after } = series
    changeSeries(draft, series, { nextDueAt: null, updatedAt: series.updatedAt })
    if (crowd && crowd.late > 0) {
      send(draft, "waitlist.continue", { seriesId }, { isInternal: true })
    }
    const next = plannedDates(series, {
      after,
      to: lastToPlan(engine, series),
      most: engine.config.limits.daysPlannedAhead + 1
    })
    if (next.length === 0) {
      logSeries(draft, series, "due")
      setSeriesTimer(draft, series)
      return
    }
    // Someone who left the organization doesn't get new dates.
    const members = await membersAmong(engine, loaded.hostIds, series.orgId)
    const hostIds = loaded.hostIds.filter((userId) => members.has(userId))
    await readNumbers(draft, hostIds)
    // When this didn't run for a while, some of them have passed already.
    const ahead = next.filter(({ startTime }) => startTime > engine.now)
    const dates = addDates(draft, loaded, ahead, { hostIds, lastPosition: await readLastPosition(engine, seriesId) })
    changeSeries(draft, series, { plannedUntil: next.at(-1)?.date ?? after, updatedAt: series.updatedAt })
    dates.forEach(({ event }) => draft.redated.add(event))
    logSeries(draft, series, "extended")
    setSeriesTimer(draft, series)
    await settleSeries(draft)
    const { missing } = await settleResources(draft, "leaveOut")
    await tellExtended(draft, { loaded, directory: await readDirectory(engine, loaded.hostIds) }, dates, missing)
  })
}

type PlacedDate = Pick<LoadedEvent, "event" | "hosts"> & {
  /** Who it's new for. Without it, that's all of its hosts. */
  userIds?: readonly (string | null)[]
}

/** What two dates of one series do to its own hosts when they're on at the same time. */
export function overlapsAmong(dates: readonly PlacedDate[]): Overlap[] {
  const inOrder = [...dates].sort((a, b) => a.event.startTime.getTime() - b.event.startTime.getTime())
  return inOrder.flatMap((date, index) => {
    const { event: one } = date
    const time = { start: one.startTime.getTime(), end: one.endTime.getTime() }
    const others: PlacedDate[] = []
    for (const other of inOrder.slice(index + 1)) {
      if (!overlaps(time, { start: other.event.startTime.getTime(), end: other.event.endTime.getTime() })) {
        break
      }
      others.push(other)
    }
    const idsOf = ({ hosts }: PlacedDate) => hosts.map(({ userId }) => userId)
    return others.flatMap((other) =>
      unique([...(date.userIds ?? idsOf(date)), ...(other.userIds ?? idsOf(other))])
        .filter((userId) => userId !== null && idsOf(date).includes(userId) && idsOf(other).includes(userId))
        .map((userId) => ({
          userId,
          resourceId: null,
          startTime: one.startTime,
          endTime: one.endTime,
          eventId: one.id,
          title: one.title,
          forEventId: other.event.id
        }))
    )
  })
}
