import type { ChoiceItem } from "../components/Choice"
import { formatClock, timeAt } from "./clock"

/** Every quarter of an hour in a day, up to midnight at its end. */
const quarters = Array.from({ length: 97 }, (_, index) => timeAt(index * 15))

const choices = (times: readonly string[]): ChoiceItem<string>[] =>
  times.map((time) => ({ value: time, label: formatClock(time) }))

/** The times and one more, such as the one already saved, which may not be on a quarter. */
const including = (times: readonly string[], saved: string) =>
  times.includes(saved) ? times : [...times, saved].toSorted()

interface HoursLimits {
  /** When the hours before these end. */
  after?: string | undefined
  /** When the hours after these start. */
  before?: string | undefined
}

/** The quarters a part of a day can be in, without touching the parts around it. */
const freeQuarters = ({ after = "", before = "25" }: HoursLimits) =>
  quarters.filter((time) => time > after && time < before)

/** When a class can start. */
export const startChoices = choices(quarters.slice(0, -1))

/** When a part of someone's day can start. */
export const hoursFrom = (saved: string, limits: HoursLimits) =>
  choices(including(freeQuarters(limits).slice(0, -1), saved))

/** When it can end. */
export const hoursTo = (from: string, saved: string, { before }: HoursLimits) =>
  choices(including(freeQuarters({ after: from, before }), saved))

/** An hour after a start, or as late as it can be. */
export function endAfter(from: string, { before }: HoursLimits): string {
  const ends = freeQuarters({ after: from, before })
  return ends[3] ?? ends.at(-1)!
}
