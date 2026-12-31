// A room's day around the time that something may be in it, for the bars in the dialog that changes a room.
import { hoursOn } from "@better-apps/scheduling/client"
import { placeEvents, type DayPart } from "../calendar/weekLayout"
import { inZone, isoDate } from "../lib/dates"
import type { BusyTime } from "../lib/scheduling"
import { minutesOf } from "../times/clock"
import type { Stretch } from "./roomUse"
import type { PlacedRoom } from "./useLocations"

export interface RoomTimes {
  /** From when its building first opens to when it last closes, or `null` on a day that it's closed. */
  open: DayPart | null
  taken: DayPart[]
  /** The time that it's about. */
  own: DayPart
}

const hourAt = (time: string) => minutesOf(time) / 60

/** A room's day around a time, from what else is in it then. */
export function timesAround({ location }: PlacedRoom, taken: readonly BusyTime[], stretch: Stretch): RoomTimes {
  const { timeZone } = location.schedule
  const from = inZone(stretch.start, timeZone)
  const day = isoDate(from)
  const start = from.getHours() + from.getMinutes() / 60
  const hours = (stretch.end.getTime() - stretch.start.getTime()) / 3_600_000
  const { hours: ranges } = hoursOn(location.schedule, day)
  return {
    open: ranges.length
      ? {
          start: Math.min(...ranges.map(([opens]) => hourAt(opens))),
          end: Math.max(...ranges.map(([, closes]) => hourAt(closes)))
        }
      : null,
    taken: placeEvents(taken, day, timeZone),
    own: { start, end: Math.min(24, start + hours) }
  }
}
