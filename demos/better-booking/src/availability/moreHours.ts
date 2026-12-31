import { defaultLimits } from "@better-apps/scheduling/client"
import { minutesOf, timeAt } from "../times/clock"

/** Some hours in a day, such as `["09:00", "17:00"]`. */
export type TimeRange = readonly [from: string, to: string]

/** What a day starts with when someone turns it on. */
export const usualHours: TimeRange = ["09:00", "17:00"]
const hour = 60
const midnight = 24 * hour

/**
 * A day's hours with another part, up to three hours long and an hour away from the others. It goes after the last part
 * if there's room, or else into a gap or before the first. `null` when the day is full.
 */
export function moreHours(ranges: readonly TimeRange[]): TimeRange[] | null {
  if (!ranges.length) {
    return [usualHours]
  }
  if (ranges.length === defaultLimits.rangesPerDay) {
    return null
  }
  for (let place = ranges.length; place > 0; place--) {
    const next = ranges[place]
    const from = minutesOf(ranges[place - 1]![1]) + hour
    const to = Math.min(from + 3 * hour, next ? minutesOf(next[0]) - hour : midnight)
    if (to - from >= hour) {
      return ranges.toSpliced(place, 0, [timeAt(from), timeAt(to)])
    }
  }
  const to = minutesOf(ranges[0]![0]) - hour
  return to >= hour ? [[timeAt(Math.max(0, to - 3 * hour)), timeAt(to)], ...ranges] : null
}
