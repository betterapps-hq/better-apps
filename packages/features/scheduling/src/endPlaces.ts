import type { OpenBooking } from "./access.js"
import { changeEvent, changePlace, logEvent, send, type Draft } from "./change.js"
import type { BookedEvent } from "./load.js"
import { aboutBooking, statusBefore } from "./messages.js"
import { clearRequest, release } from "./places.js"
import { setTimer } from "./timers.js"
import { toEndedBy } from "./views.js"

/** Some dates of a booking that end together. */
export type Ending = Pick<OpenBooking, "booking" | "events" | "directory"> & { dates: readonly BookedEvent[] }

/**
 * Ends what bookings have on some dates, because it was given up or a host said no. A call that nobody else booked is
 * cancelled with it. Each booking has a message of its own.
 */
export async function endPlaces(
  draft: Draft,
  endings: readonly Ending[],
  { status, reason }: { status: "cancelled" | "declined"; reason: string | null }
): Promise<void> {
  const { changedBy, userId } = draft.by
  const ending = { reason, endedBy: changedBy, endedById: userId }
  const ended = endings.map(({ dates, ...opened }) => ({
    ...opened,
    dates: dates.map((loaded) => ({
      loaded,
      before: loaded.ranOut ? { previousStatus: "pending" as const } : statusBefore(loaded)
    }))
  }))
  for (const { booking, dates } of ended) {
    for (const { loaded } of dates) {
      const { event, place } = loaded
      if (event.status === "scheduled" || loaded.ranOut) {
        changeEvent(draft, event, { status: "cancelled", ...ending })
      }
      loaded.ranOut = false
      clearRequest(draft, loaded)
      changePlace(draft, place, { status, ...ending })
      logEvent(draft, event, status, { bookingId: booking.id })
      setTimer(draft, event)
    }
  }
  await release(
    draft,
    endings.flatMap(({ dates }) => dates)
  )
  for (const { dates, ...opened } of ended) {
    const { directory, booking } = opened
    send(draft, `booking.${status}`, {
      ...aboutBooking(draft.engine, opened, directory, dates),
      reason,
      endedBy: toEndedBy(directory, booking, changedBy, userId)
    })
  }
}
