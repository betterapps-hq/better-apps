// Times of day the way scheduling keeps them: local, from `00:00` to `24:00`.
import { addMinutes, format } from "date-fns"
import { count, joinNames } from "../lib/words"

/** A day without a clock change, to count its minutes. */
const day = new Date(2027, 0, 1)

/** The minutes from midnight to a time such as `09:30`. */
export function minutesOf(time: string): number {
  const [hours = 0, minutes = 0] = time.split(":").map(Number)
  return hours * 60 + minutes
}

/** The time that many minutes after midnight, such as `09:30`. */
export const timeAt = (minutes: number) => (minutes === 1440 ? "24:00" : format(addMinutes(day, minutes), "HH:mm"))

/** Such as "9:30 AM". */
export const formatClock = (time: string) =>
  time === "24:00" ? "Midnight" : format(addMinutes(day, minutesOf(time)), "h:mm a")

/** Such as "1:30 to 5:00 PM", or "9:00 AM to 12:30 PM". */
export function formatClockRange([from, to]: readonly [string, string]): string {
  const [start, end] = [formatClock(from), formatClock(to)]
  return `${start.slice(-3) === end.slice(-3) ? start.slice(0, -3) : start} to ${to === "24:00" ? "midnight" : end}`
}

/** How long something takes, such as "45 min" or "2 hours". */
export const formatLength = (minutes: number) => (minutes % 60 ? `${minutes} min` : count(minutes / 60, "hour"))

/** A time in fewer words and inside a sentence, such as "9 AM", "9:30 AM" or "midnight". */
export const formatShortClock = (time: string) => (time === "24:00" ? "midnight" : formatClock(time).replace(":00", ""))

/** The parts of a day in few words, such as "10 AM to 12:30 PM and 2 PM to 9 PM". */
export const formatDayHours = (ranges: readonly (readonly [string, string])[]) =>
  joinNames(
    ranges.map(([from, to]) =>
      from === "00:00" && to === "24:00" ? "all day" : `${formatShortClock(from)} to ${formatShortClock(to)}`
    )
  )
