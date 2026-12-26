// What a series says about its dates as a whole: when the first and the last one are, and when its timer runs next.
import { changeSeries, logSeries, send, type Draft } from "./change.js"
import { findIn, isPresent, unique, type Engine } from "./engine.js"
import { addDays, dateAt, startOfDay } from "./localTime.js"
import { hasNoEnd, plannedDates, type Planned } from "./recurrence.js"
import { eventModel, seriesModel, type EventRow, type SeriesRow } from "./schema.js"
import { isDue } from "./timers.js"
import { seriesWaitlistCloses } from "./waitlistTime.js"

/** The next day a rule gives, for a series that goes on. */
const nextOf = (series: SeriesRow): Planned | undefined =>
  hasNoEnd(series.recurrence) ? plannedDates(series, { after: series.plannedUntil, most: 1 })[0] : undefined

/** The day of the last date that a series has on the calendar, or today when none of them is on. */
const lastDayOf = ({ status, lastStartTime, timeZone }: SeriesRow, now: Date): string =>
  dateAt((status === "scheduled" ? lastStartTime : now).getTime(), timeZone)

/**
 * The last day that a series with no end gets dates for now. When none is after today, that's at least the next one.
 */
export function lastToPlan({ config, now }: Engine, series: SeriesRow): string {
  const today = dateAt(now.getTime(), series.timeZone)
  const horizon = addDays(today, config.limits.daysPlannedAhead)
  if (lastDayOf(series, now) > today) {
    return horizon
  }
  const after = series.plannedUntil > today ? series.plannedUntil : today
  const [next] = plannedDates(series, { after, most: 1 })
  return next && next.date > horizon ? next.date : horizon
}

/**
 * When the next date of a series that goes on has to be on the calendar: as soon as it's near enough, and no later than
 * the day of the one before it. So there's always one ahead, and a series whose last date is over is over itself.
 */
function plansNextAt({ config, now }: Engine, series: SeriesRow): number | undefined {
  const next = nextOf(series)
  const days = next && [addDays(next.date, -config.limits.daysPlannedAhead), lastDayOf(series, now)]
  return days && startOfDay(days.sort()[0]!, series.timeZone)
}

/**
 * Sets a series' one timer for whatever comes first: when its next date has to be on the calendar, or when the waitlist
 * of a series that's booked as a whole closes. A series with an end has all of its dates.
 */
export function setSeriesTimer(draft: Draft, series: SeriesRow): void {
  const { now } = draft.engine
  if (isDue(series.nextDueAt, now)) {
    return
  }
  const plansAt = plansNextAt(draft.engine, series)
  const closes = series.bookedAsWhole && series.status === "scheduled" ? seriesWaitlistCloses(series) : null
  const due = [...(plansAt === undefined ? [] : [plansAt]), ...(closes && closes > now ? [closes.getTime()] : [])]
  const nextDueAt = due.length === 0 ? null : new Date(Math.min(...due))
  if (nextDueAt?.getTime() === series.nextDueAt?.getTime()) {
    return
  }
  changeSeries(draft, series, { nextDueAt, updatedAt: series.updatedAt })
  if (nextDueAt) {
    const data = { seriesId: series.id, dueAt: nextDueAt }
    send(draft, "series.due", data, { availableAt: nextDueAt, isInternal: true })
  }
}

/**
 * Brings a series up to date with those of its dates that move, end or come back. The series is read before the other
 * dates, by this or by the change already, and its next number is taken. So two dates that end at once can't each find
 * the other one still on. A change that tells about the series does this before it does.
 */
export async function settleSeries(draft: Draft): Promise<void> {
  const { db, now } = draft.engine
  const ids = unique([...draft.redated].map(({ seriesId }) => seriesId).filter(isPresent))
  const changed = [...draft.updated].flatMap(([row, { model }]) => (model === seriesModel ? [row as SeriesRow] : []))
  const known = ids.flatMap((id) => changed.find((series) => series.id === id) ?? [])
  const others = ids.filter((id) => !known.some((series) => series.id === id))
  const all = [...known, ...(await findIn<SeriesRow>(db, seriesModel, "id", others))]
  await Promise.all(
    all.map(async (series) => {
      const dates = [...draft.redated].filter(({ seriesId }) => seriesId === series.id)
      const nextOn = async (direction: "asc" | "desc") =>
        db.findMany<Pick<EventRow, "startTime">>({
          model: eventModel,
          where: [
            { field: "seriesId", value: series.id },
            { field: "status", value: "scheduled" },
            { field: "id", operator: "not_in", value: dates.map(({ id }) => id) }
          ],
          sortBy: { field: "startTime", direction },
          limit: 1,
          select: ["startTime"]
        })
      const ends = await Promise.all([nextOn("asc"), nextOn("desc")])
      const closed = seriesWaitlistCloses(series)
      const starts = [...ends.flat(), ...dates.filter(({ status }) => status === "scheduled")].map(({ startTime }) =>
        startTime.getTime()
      )
      changeSeries(
        draft,
        series,
        starts.length === 0
          ? { status: "cancelled" }
          : {
              status: "scheduled",
              firstStartTime: new Date(Math.min(...starts)),
              lastStartTime: new Date(Math.max(...starts))
            }
      )
      // The waitlist of a series closes before its first date, wherever that is now.
      setSeriesTimer(draft, series)
      const closes = series.bookedAsWhole && series.status === "scheduled" ? seriesWaitlistCloses(series) : null
      if (closes && closes <= now && closed && closed > now) {
        send(draft, "waitlist.continue", { seriesId: series.id }, { isInternal: true })
      }
      if (!draft.counted.has(series.id)) {
        logSeries(draft, series, "dates")
      }
    })
  )
  draft.redated.clear()
}
