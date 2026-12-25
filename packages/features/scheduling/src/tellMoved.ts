// What the app hears when one date of a booking moves.
import type { OpenBooking } from "./access.js"
import { send, type Draft } from "./change.js"
import { as, type BookedEvent, type Placed } from "./load.js"
import { aboutBooking, aboutConfirmed, type statusBefore } from "./messages.js"
import { toEndedBy, toPlaceStatus } from "./views.js"

type Told = {
  moved: BookedEvent
  before: { previousEventId: string; previousStartTime: Date; previousEndTime: Date }
  status: ReturnType<typeof statusBefore>
  /** The dates that a host has to say yes to now. */
  asked: readonly BookedEvent[]
  reason: string | null
  people: readonly Placed[]
}

export function tellMoved(draft: Draft, opened: OpenBooking, told: Told): void {
  const { engine } = draft
  const { directory, booking } = opened
  const { moved: loaded, before, status, asked, reason } = told
  const along = told.people.map((one) => as(loaded, one))
  const isNewStatus = toPlaceStatus(loaded).status !== status.previousStatus
  send(draft, "booking.updated", {
    ...aboutBooking(engine, opened, directory, [{ loaded, before: {} }], along),
    changed: [...(isNewStatus ? ["status"] : []), "startTime", "endTime"],
    reason
  })
  send(draft, "booking.rescheduled", {
    ...aboutBooking(engine, opened, directory, [{ loaded, before }], along),
    reason,
    rescheduledBy: toEndedBy(directory, booking, draft.by.changedBy, draft.by.userId)
  })
  if (asked.length > 0) {
    const events = asked.map((date) => ({ loaded: date, before: {} }))
    send(draft, "booking.requested", aboutBooking(engine, opened, directory, events))
  } else if (status.previousStatus === "pending" || status.previousStatus === "declined") {
    send(draft, "booking.confirmed", aboutConfirmed(engine, opened, directory, [{ loaded, before: status }]))
  }
}
