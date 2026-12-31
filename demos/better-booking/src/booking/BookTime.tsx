import { getRouteApi } from "@tanstack/react-router"
import type { BookableEventType } from "../site/site.functions"
import { useTimes } from "../times/useTimes"
import { useGuestTimeZone } from "../timeZones/useGuestTimeZone"
import { GuestDetails } from "./GuestDetails"
import { PickTime } from "./PickTime"

const route = getRouteApi("/book/$org/$slug")

interface BookTimeProps {
  eventType: BookableEventType
  /** Its room's, when everyone can know. */
  address: string | null
}

/** Books an event type: a time first, then who it's for. */
export function BookTime({ eventType, address }: BookTimeProps) {
  const { weeks = 1, time, details } = route.useSearch()
  const { timeZone } = useGuestTimeZone()
  const times = useTimes({ eventType, timeZone, picked: time })
  const maxOccurrences = eventType.recurrence ? eventType.maxOccurrences : 1
  const occurrences = Math.min(weeks, maxOccurrences)
  if (details && time) {
    return <GuestDetails eventType={eventType} times={times} startTime={time} occurrences={occurrences} />
  }
  return (
    <PickTime
      eventType={eventType}
      address={address}
      times={times}
      occurrences={occurrences}
      maxOccurrences={maxOccurrences}
    />
  )
}
