import type { ChoiceItem } from "../components/Choice"
import { formatTime, timeAt } from "../lib/dates"

/** Every quarter of an hour in the day, after a time when it's given. */
export function timeChoices(after?: string): ChoiceItem<string>[] {
  return Array.from({ length: 96 }, (_, index) => timeAt(index * 15))
    .filter((time) => after === undefined || time > after)
    .map((time) => ({ value: time, label: formatTime(time) }))
}
