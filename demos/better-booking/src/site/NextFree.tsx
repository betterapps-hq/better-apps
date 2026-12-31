import { addDays, differenceInCalendarDays, format } from "date-fns"
import { useState } from "react"
import { formatTime, inZone } from "../lib/dates"
import { useAvailability } from "../lib/scheduling"
import { useGuestTimeZone } from "../timeZones/useGuestTimeZone"

/** How far ahead to look. */
const days = 14

/** When a lesson can be booked next, such as "Free today from 5:00 PM" or "Free tomorrow". */
export function NextFree({ eventTypeId }: { eventTypeId: string }) {
  const { timeZone } = useGuestTimeZone()
  // When the page opened, so the times aren't asked for again each moment.
  const [openedAt] = useState(() => new Date())
  const { days: found } = useAvailability({
    eventTypeId,
    from: openedAt.toISOString(),
    to: addDays(openedAt, days).toISOString(),
    timeZone
  })
  const first = found.flatMap(({ slots }) => slots)[0]
  if (!first) {
    return null
  }
  const day = inZone(first.startTime, timeZone)
  const later = differenceInCalendarDays(day, inZone(openedAt, timeZone))
  if (later === 0) {
    return `Free today from ${formatTime(first.startTime, timeZone)}`
  }
  return later === 1 ? "Free tomorrow" : `Free ${format(day, later < 7 ? "EEEE" : "EEE, MMM d")}`
}
