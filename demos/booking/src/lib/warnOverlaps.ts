import type { OutputOf } from "@better-apps/scheduling/client"
import type { App } from "../appTypes"
import { alerts } from "../ui"
import { formatShortDate, formatTime } from "./dates"
import { count } from "./words"

type Overlap = OutputOf<App, "updateEvent">["overlaps"][number]

/** Says what a host has already at a time that something was put on top of. */
export function warnOverlaps(overlaps: readonly Overlap[], timeZone: string): void {
  const [first, ...others] = overlaps
  if (!first) {
    alerts.dismiss("overlaps")
    return
  }
  const { title, startTime } = first
  const when = `${formatShortDate(startTime, timeZone)}, ${formatTime(startTime, timeZone)}`
  const more = others.length ? `, and at ${count(others.length, "other time")}` : ""
  alerts.warning({
    id: "overlaps",
    title: `Its host already has ${title ?? "something"} on ${when}${more}. Both are on the calendar.`
  })
}
