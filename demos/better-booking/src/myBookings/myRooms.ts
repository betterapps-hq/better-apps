import { countBy, orderBy, uniq } from "@buildkitgg/typescript-utils"
import { format } from "date-fns"
import { formatTimes, inZone } from "../lib/dates"
import { hostNames } from "../lib/hosts"
import type { BookingEvent } from "../lib/scheduling"
import { count, joinNames } from "../lib/words"

/** The room that most of someone's dates are in, when there's one, to tell the other dates apart from. */
export function usualRoomId(dates: readonly Pick<BookingEvent, "resourceIds">[]): string | undefined {
  const uses = Object.entries(
    countBy(
      dates.flatMap(({ resourceIds }) => resourceIds.slice(0, 1)),
      (roomId) => roomId
    )
  )
  const [most, next] = orderBy(uses, [([, times]) => times], ["desc"])
  return most && most[1] > (next?.[1] ?? 0) ? most[0] : undefined
}

/** What someone booked in a line, such as "Mondays with Ada Lovelace, 5:00 to 6:00 PM". */
export function describeDates(
  dates: readonly Pick<BookingEvent, "startTime" | "endTime" | "hosts">[],
  timeZone: string
): string {
  const hosts = hostNames(dates[0]!.hosts)
  if (dates.length === 1) {
    return `With ${hosts}`
  }
  const times = uniq(dates.map(({ startTime, endTime }) => formatTimes(startTime, endTime, timeZone)))
  const days = uniq(dates.map(({ startTime }) => format(inZone(startTime, timeZone), "EEEE")))
  return times.length === 1 && days.length < 4
    ? `${joinNames(days.map((day) => `${day}s`))} with ${hosts}, ${times[0]}`
    : `${count(dates.length, "date")} with ${hosts}`
}
