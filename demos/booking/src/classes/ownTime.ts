import { formatTime, timeOf } from "../lib/dates"
import type { ClassDetails } from "../scheduling/host.functions"

/** The time to show with a date, such as ", 11:00 PM", when it isn't the one at the top of the class's page. */
export function ownTime({ dates }: ClassDetails, start: string): string {
  const [first] = dates
  return first && timeOf(first.start) !== timeOf(start) ? `, ${formatTime(start)}` : ""
}
