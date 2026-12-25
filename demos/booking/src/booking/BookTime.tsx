import { getRouteApi } from "@tanstack/react-router"
import type { BookableEventType } from "../scheduling/guest.functions"
import { GuestDetails } from "./GuestDetails"
import { PickTime } from "./PickTime"

const route = getRouteApi("/book/$org/$slug")

/** Books an event type: a time first, then who it's for. */
export function BookTime({ item }: { item: BookableEventType }) {
  const { weeks = 1, time, details } = route.useSearch()
  const occurrences = Math.min(weeks, item.maxOccurrences)
  if (details && time && time > item.now) {
    return <GuestDetails item={item} time={time} occurrences={occurrences} />
  }
  return <PickTime item={item} time={time ?? null} occurrences={occurrences} />
}
