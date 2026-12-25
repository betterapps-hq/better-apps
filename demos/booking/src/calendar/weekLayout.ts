import { minutesOf, timeOf } from "../lib/dates"
import type { CalendarEntry } from "../scheduling/host.functions"

/** An entry with its place in its day's column. */
export interface PlacedEntry {
  entry: CalendarEntry
  /** Hours after the first one shown. */
  start: number
  hours: number
  /** Which of the columns that entries at the same time share. */
  lane: number
  lanes: number
}

const hourOf = (local: string) => minutesOf(timeOf(local)) / 60

/** The first and last hour a week shows: 9 AM to 8 PM, or more when something is earlier or later. */
export function hoursShown(entries: readonly CalendarEntry[]): { first: number; last: number } {
  return {
    first: Math.min(9, ...entries.map(({ start }) => Math.floor(hourOf(start)))),
    last: Math.max(20, ...entries.map(({ end }) => Math.ceil(hourOf(end))))
  }
}

/** Places a day's entries, side by side where they overlap. */
export function placeEntries(entries: readonly CalendarEntry[], firstHour: number): PlacedEntry[] {
  const placed: PlacedEntry[] = []
  let group: PlacedEntry[] = []
  let groupEnd = ""
  const closeGroup = () => {
    const lanes = Math.max(0, ...group.map(({ lane }) => lane)) + 1
    for (const item of group) {
      item.lanes = lanes
    }
    group = []
  }
  for (const entry of entries.toSorted((one, other) => one.start.localeCompare(other.start))) {
    if (entry.start >= groupEnd) {
      closeGroup()
    }
    const taken = new Set(group.filter((item) => item.entry.end > entry.start).map(({ lane }) => lane))
    let lane = 0
    while (taken.has(lane)) {
      lane += 1
    }
    const start = hourOf(entry.start)
    const item = { entry, start: start - firstHour, hours: hourOf(entry.end) - start, lane, lanes: 1 }
    group.push(item)
    placed.push(item)
    groupEnd = entry.end > groupEnd ? entry.end : groupEnd
  }
  closeGroup()
  return placed
}
