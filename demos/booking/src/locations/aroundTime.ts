// A room's day around the time that something may be in it, for the bars in the dialog that changes a room.
import { placeEvents } from "../calendar/weekLayout"
import { inZone, isoDate } from "../lib/dates"
import type { CalendarEvent } from "../lib/scheduling"
import { minutesOf } from "../times/clock"
import { hoursOn } from "./openingHours"
import type { Stretch } from "./roomUse"
import type { PlacedRoom } from "./useLocations"

/** A part of a day, in hours after midnight at the building. */
export interface DayPart {
  start: number
  end: number
}

export interface RoomTimes {
  /** From when its building first opens to when it last closes, or `null` on a day that it's closed. */
  open: DayPart | null
  taken: DayPart[]
  /** The time that it's about. */
  own: DayPart
}

const hourAt = (time: string) => minutesOf(time) / 60

/** A room's day around a time, from what else it `uses` then. */
export function timesAround({ location }: PlacedRoom, uses: readonly CalendarEvent[], stretch: Stretch): RoomTimes {
  const { timeZone } = location.schedule
  const from = inZone(stretch.start, timeZone)
  const day = isoDate(from)
  const start = from.getHours() + from.getMinutes() / 60
  const hours = (stretch.end.getTime() - stretch.start.getTime()) / 3_600_000
  const ranges = hoursOn(location.schedule, day)
  return {
    open: ranges.length
      ? {
          start: Math.min(...ranges.map(([opens]) => hourAt(opens))),
          end: Math.max(...ranges.map(([, closes]) => hourAt(closes)))
        }
      : null,
    taken: placeEvents(
      uses.filter(({ startTime }) => isoDate(inZone(startTime, timeZone)) === day),
      timeZone
    ),
    own: { start, end: Math.min(24, start + hours) }
  }
}
