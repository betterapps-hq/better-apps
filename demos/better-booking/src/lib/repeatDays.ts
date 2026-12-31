import { inZone, type Moment } from "./dates"
import { weekdayName, weekdayOf, weekdays } from "./weekdays"
import { joinNames } from "./words"

interface Repeats {
  /** The rule, such as `FREQ=WEEKLY;BYDAY=TU,TH`. */
  recurrence: string
  startTime: Moment
  timeZone: string
}

/**
 * The days that something is on every week, such as "Tuesdays and Thursdays", or "Tue and Thu". `null` for any other
 * rule.
 */
export function repeatDays({ recurrence, startTime, timeZone }: Repeats, length: "long" | "short"): string | null {
  const rule = new Map(recurrence.split(";").map((part) => part.split("=", 2) as [string, string]))
  if (rule.get("FREQ") !== "WEEKLY" || (rule.get("INTERVAL") ?? "1") !== "1") {
    return null
  }
  const own = rule.get("BYDAY")?.split(",") ?? [weekdayOf(inZone(startTime, timeZone))]
  const names = weekdays.filter((day) => own.includes(day)).map(weekdayName)
  return joinNames(names.map((name) => (length === "long" ? `${name}s` : name.slice(0, 3))))
}
