import { format } from "date-fns"
import { formatShortDate, inZone } from "../lib/dates"
import { repeatDays } from "../lib/repeatDays"
import { count } from "../lib/words"
import type { RoomDates, RoomUse } from "../server/roomUses"
import { formatShortClock } from "../times/clock"

/** Such as "Tuesdays and Thursdays, until Mar 11", "3 dates, until Feb 9" or "Tue, Jan 12 at 6 PM". */
function describeDates({ count: dates, first, last, timeZone, recurrence }: RoomDates): string {
  if (dates === 1) {
    return `${formatShortDate(first, timeZone)} at ${formatShortClock(format(inZone(first, timeZone), "HH:mm"))}`
  }
  const days = recurrence && repeatDays({ recurrence, startTime: first, timeZone }, "long")
  return `${days ?? count(dates, "date")}, until ${format(inZone(last, timeZone), "MMM d")}`
}

/** Something that's still in a room: its name, and under that when it's there. */
export function describeUse({ title, guest, dates }: RoomUse): { name: string; about: string } {
  if (!dates) {
    return { name: title, about: "Event type" }
  }
  const when = describeDates(dates)
  return guest ? { name: guest, about: `${title}, ${when}` } : { name: title, about: when }
}
