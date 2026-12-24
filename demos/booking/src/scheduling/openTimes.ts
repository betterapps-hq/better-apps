// When an event type can be booked. The real feature works this out in the database; the stand-in has few enough
// bookings to do it in memory.
import { addDays, addMinutes, at, dateOf, datesFrom, minutesOf, timeAt, weekdayOf } from "../lib/dates"
import type { EventType, Schedule, Studio, TimeRange, Weekday } from "./types"

/** Monday to Friday, 9 to 5, until someone sets their own hours. */
export const defaultWeekly: Partial<Record<Weekday, TimeRange[]>> = Object.fromEntries(
  (["MO", "TU", "WE", "TH", "FR"] as const).map((day) => [day, [["09:00", "17:00"]] satisfies TimeRange[]])
)

export interface OpenTime {
  start: string
  hostIds: string[]
}

export interface OpenDay {
  date: string
  times: OpenTime[]
}

interface Busy {
  id: string
  hostIds: readonly string[]
  start: string
  end: string
  itemId: string
  /** Minutes the hosts stay free afterwards. */
  breakAfter: number
}

/** The hours someone can be booked on a date. The last change that covers a date counts. */
export function hoursOn(schedule: Schedule | undefined, date: string): readonly TimeRange[] {
  const change = schedule?.changes.findLast(({ from, to }) => from <= date && date <= to)
  return change?.hours ?? (schedule?.weekly ?? defaultWeekly)[weekdayOf(date)] ?? []
}

/** Everything that keeps hosts busy. A request that's waiting for an answer holds its time. */
export function busyTimes({ bookings, classes, eventTypes }: Studio): Busy[] {
  const breaks = new Map(eventTypes.map(({ id, breakAfter }) => [id, breakAfter]))
  return [
    ...bookings
      .filter(({ itemId }) => breaks.has(itemId))
      .flatMap(({ dates, hostIds, itemId }) =>
        dates
          .filter(({ status }) => status === "confirmed" || status === "pending")
          .map(({ id, start, end }) => ({ id, start, end, hostIds, itemId, breakAfter: breaks.get(itemId) ?? 0 }))
      ),
    ...classes.flatMap(({ dates, hostId, id: itemId }) =>
      dates
        .filter(({ isCancelled }) => !isCancelled)
        .map(({ id, start, end }) => ({ id, start, end, hostIds: [hostId], itemId, breakAfter: 0 }))
    )
  ]
}

/** The hosts whose turn comes first: whoever has the fewest this month, and then whoever hosted longest ago. */
export function inTurn(eventType: EventType, busy: readonly Busy[], month: string): string[] {
  const hosted = busy.filter(({ itemId }) => itemId === eventType.id)
  const turns = eventType.hostIds.map((hostId) => {
    const own = hosted.filter(({ hostIds }) => hostIds.includes(hostId))
    const last =
      own
        .map(({ start }) => start)
        .toSorted()
        .at(-1) ?? ""
    return { hostId, count: own.filter(({ start }) => start.startsWith(month)).length, last }
  })
  return turns
    .toSorted((one, other) => one.count - other.count || one.last.localeCompare(other.last))
    .map(({ hostId }) => hostId)
}

export interface OpenTimesOptions {
  from: string
  to: string
  now: string
  /** How many weeks in a row have to be free. */
  occurrences?: number
  /** Only with these hosts, such as when an appointment moves. */
  hostIds?: readonly string[]
  /** A date that's moving. It doesn't stand in its own way, and where it is now isn't a new time. */
  movingId?: string
}

/** The times someone can pick, by date. Every date from `from` to `to` is there. */
export function findOpenTimes(studio: Studio, eventType: EventType, options: OpenTimesOptions): OpenDay[] {
  const { from, to, now, occurrences = 1, movingId } = options
  const { durationMinutes, breakAfter, maxPerDay, startsEvery, hosting } = eventType
  const allBusy = busyTimes(studio)
  const busy = allBusy.filter(({ id }) => id !== movingId)
  const movingFrom = allBusy.find(({ id }) => id === movingId)?.start
  const candidates = options.hostIds ?? eventType.hostIds
  const earliest = addMinutes(now, eventType.minimumNotice)
  const latest = addDays(dateOf(now), eventType.daysAhead)

  /** The starts one host has free on a date. */
  const freeStarts = (hostId: string, date: string): string[] => {
    // The days around this one count too, since a break can run past midnight.
    const own = busy.filter(({ hostIds }) => hostIds.includes(hostId))
    const sameDay = own.filter(({ itemId, start }) => itemId === eventType.id && dateOf(start) === date)
    if (maxPerDay !== null && sameDay.length >= maxPerDay) {
      return []
    }
    const hours = hoursOn(
      studio.schedules.find(({ userId }) => userId === hostId),
      date
    )
    const step = startsEvery ?? durationMinutes
    return hours.flatMap(([opens, closes]) => {
      const last = minutesOf(closes) - durationMinutes
      const count = Math.max(0, Math.floor((last - minutesOf(opens)) / step) + 1)
      return Array.from({ length: count }, (_, index) => at(date, timeAt(minutesOf(opens) + index * step))).filter(
        (start) => {
          const freeAgain = addMinutes(start, durationMinutes + breakAfter)
          return own.every((other) => freeAgain <= other.start || start >= addMinutes(other.end, other.breakAfter))
        }
      )
    })
  }

  const free = new Map<string, Set<string>>()
  const isFree = (hostId: string, start: string) => {
    const key = `${hostId} ${dateOf(start)}`
    const starts = free.get(key) ?? new Set(freeStarts(hostId, dateOf(start)))
    free.set(key, starts)
    return starts.has(start)
  }

  return datesFrom(from, to).map((date) => {
    if (date > latest) {
      return { date, times: [] }
    }
    const starts = [...new Set(candidates.flatMap((hostId) => freeStarts(hostId, date)))]
      .filter((start) => start >= earliest && start !== movingFrom)
      .toSorted()
    const order = hosting === "turns" ? inTurn(eventType, busy, date.slice(0, 7)) : candidates
    const times = starts.flatMap((start) => {
      const weeks = Array.from({ length: occurrences }, (_, week) =>
        at(addDays(dateOf(start), week * 7), start.slice(11))
      )
      const hosts = order.filter((hostId) => candidates.includes(hostId) && weeks.every((week) => isFree(hostId, week)))
      if (hosting === "together") {
        return hosts.length === candidates.length ? [{ start, hostIds: [...candidates] }] : []
      }
      return hosts[0] ? [{ start, hostIds: [hosts[0]] }] : []
    })
    return { date, times }
  })
}
