// What a change does to the rows of everyone in an event: when they're busy, and what a host asks.
import { withBreaks } from "./availability.js"
import { changePlace, takeNumber, type Draft } from "./change.js"
import { isPresent } from "./engine.js"
import type { LoadedEvent } from "./load.js"

export const hostIds = ({ hosts }: Pick<LoadedEvent, "hosts">): string[] =>
  hosts.map(({ userId }) => userId).filter(isPresent)

/**
 * Sets when everyone in an event is busy, from its own times. Its hosts take a number. Whoever booked takes one when
 * they picked the time themselves.
 */
export function occupy(
  draft: Draft,
  { event, hosts, place }: LoadedEvent,
  { isByBooker }: { isByBooker: boolean }
): void {
  const { startTime, endTime, settings } = event
  const busy = withBreaks(startTime.getTime(), endTime.getTime(), settings)
  for (const host of hosts) {
    changePlace(draft, host, {
      startTime,
      busyFrom: new Date(busy.start),
      busyTo: new Date(busy.end),
      ...(host.userId === null ? {} : { busyNumber: takeNumber(draft, host.userId) })
    })
  }
  if (place) {
    const hasPlace = place.status === "confirmed"
    changePlace(draft, place, {
      startTime,
      busyFrom: hasPlace ? startTime : null,
      busyTo: hasPlace ? endTime : null,
      ...(isByBooker && place.userId !== null ? { busyNumber: takeNumber(draft, place.userId) } : {})
    })
  }
}

/** Frees everyone in an event. Each row keeps its number, or a slower change could take it and land on the same time. */
export function release(draft: Draft, { hosts, place }: LoadedEvent): void {
  for (const row of [...hosts, ...(place ? [place] : [])]) {
    changePlace(draft, row, { busyFrom: null, busyTo: null })
  }
}

/** Clears what a host asked, once it's settled. */
export function clearRequest(draft: Draft, { hosts }: LoadedEvent): void {
  for (const host of hosts.filter(({ answer }) => answer !== null)) {
    changePlace(draft, host, {
      answer: null,
      comment: null,
      proposedStartTime: null,
      proposedEndTime: null,
      answeredAt: null
    })
  }
}
