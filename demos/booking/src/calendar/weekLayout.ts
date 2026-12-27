import { inZone } from "../lib/dates"
import type { CalendarEvent } from "../lib/scheduling"

/** A part of a day, in hours after midnight. */
export interface DayPart {
  start: number
  end: number
}

/** An event with its place in its day's column. */
export interface PlacedEvent extends DayPart {
  event: CalendarEvent
  /** Which of the columns that events at the same time share. */
  lane: number
  lanes: number
}

const hourOf = (moment: string, timeZone: string) => {
  const local = inZone(moment, timeZone)
  return local.getHours() + local.getMinutes() / 60
}

/** Places a day's events, side by side where they overlap. */
export function placeEvents(events: readonly CalendarEvent[], timeZone: string): PlacedEvent[] {
  const placed: PlacedEvent[] = []
  let group: PlacedEvent[] = []
  const closeGroup = () => {
    const lanes = Math.max(0, ...group.map(({ lane }) => lane)) + 1
    for (const item of group) {
      item.lanes = lanes
    }
    group = []
  }
  for (const event of events) {
    const start = hourOf(event.startTime, timeZone)
    const hours = (Date.parse(event.endTime) - Date.parse(event.startTime)) / 3_600_000
    if (group.every(({ end }) => end <= start)) {
      closeGroup()
    }
    const taken = new Set(group.filter(({ end }) => end > start).map(({ lane }) => lane))
    let lane = 0
    while (taken.has(lane)) {
      lane += 1
    }
    const item = { event, start, end: Math.min(24, start + hours), lane, lanes: 1 }
    group.push(item)
    placed.push(item)
  }
  closeGroup()
  return placed
}
