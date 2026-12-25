import type { ChoiceItem } from "../components/Choice"
import { formatTime, minutesOf, timeAt } from "../lib/dates"

const quarters = Array.from({ length: 96 }, (_, index) => timeAt(index * 15))

interface TimeLimits {
  after?: string
  before?: string
  /** A time to offer whatever the limits are, such as the one already saved. */
  including?: string
}

/** Every quarter of an hour in the day, or the ones between two times. */
export function timeChoices({ after = "", before = "24:00", including }: TimeLimits = {}): ChoiceItem<string>[] {
  const times = quarters.filter((time) => time > after && time < before)
  if (including !== undefined && !times.includes(including)) {
    times.push(including)
    times.sort()
  }
  return times.map((time) => ({ value: time, label: formatTime(time) }))
}

/** The quarters something can start at and still end before a time, or on the same day. */
export function startChoices({ before = "24:00", ...limits }: TimeLimits = {}): ChoiceItem<string>[] {
  return timeChoices({ ...limits, before: timeAt(minutesOf(before) - 15) })
}

/** An hour after a start, or the last quarter before a time or the end of the day. */
export function endAfter(start: string, before?: string): string {
  const ends = timeChoices({ after: start, before })
  return (ends[3] ?? ends.at(-1))!.value
}
