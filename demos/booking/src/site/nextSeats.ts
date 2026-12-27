import { differenceInCalendarDays, format } from "date-fns"
import { inZone, type Moment } from "../lib/dates"
import { describeSeatsLeft } from "../lib/seats"

export interface NextDate {
  startTime: Moment
  capacity: number | null
  seatsLeft: number
}

/** The day of the next date in a sentence, such as "tonight", "Saturday" or "on Jan 23". */
function dayWords(startTime: Moment, now: Date, timeZone: string): string {
  const day = inZone(startTime, timeZone)
  const later = differenceInCalendarDays(day, inZone(now, timeZone))
  if (later === 0) {
    return day.getHours() >= 17 ? "tonight" : "today"
  }
  if (later === 1) {
    return "tomorrow"
  }
  return later < 7 ? format(day, "EEEE") : `on ${format(day, "MMM d")}`
}

/** What's left on a class's next date, such as "3 seats left tonight" or "Full Saturday". */
export const describeNextSeats = (next: NextDate, now: Date, timeZone: string) =>
  `${next.seatsLeft ? describeSeatsLeft(next) : "Full"} ${dayWords(next.startTime, now, timeZone)}`
