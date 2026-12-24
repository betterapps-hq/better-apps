import type { OpenBooking } from "./access.js"
import { changeEvent, logEvent, send, type Draft } from "./change.js"
import { as, loadPeople, type BookedEvent } from "./load.js"
import { aboutBooking, statusBefore } from "./messages.js"
import { clearRequest, freeEveryone, freeHosts, holdHosts, holdWithout, setPlace } from "./places.js"
import { setTimer } from "./timers.js"
import { toEndedBy } from "./views.js"

/** Some dates of a booking that end together. */
export type Ending = Pick<OpenBooking, "booking" | "events" | "invitationComment" | "directory"> & {
  dates: readonly BookedEvent[]
}

type How = { status: "cancelled" | "declined"; reason: string | null }

/** Ends the places that some bookings have in one event. Returns who else that's the end of the event for. */
async function endIn(draft: Draft, dates: readonly BookedEvent[], { status, reason }: How): Promise<BookedEvent[]> {
  const { engine, by } = draft
  const [first] = dates
  if (!first) {
    return []
  }
  const { event } = first
  const ending = { reason, endedBy: by.changedBy, endedById: by.userId }
  const isOn = event.status === "scheduled" || first.hasEnded
  const hold = isOn ? await holdWithout(engine, first, dates) : null
  const places = dates.map(({ place }) => place)
  const isOver = isOn && hold === null
  const others = isOver ? (await loadPeople(engine, first)).filter(({ place }) => !places.includes(place)) : []
  if (isOver) {
    // Nobody else booked this, so it's cancelled, also for the people who were asked along.
    changeEvent(draft, event, { status: "cancelled", ...ending })
    freeHosts(draft, [first])
    if (others.length > 0) {
      freeEveryone(draft, first, others, ending, places)
    }
  }
  if (dates.some(({ booking }) => !booking.isInvited)) {
    clearRequest(draft, first)
  }
  for (const loaded of dates) {
    const { place, booking } = loaded
    loaded.ranOut = false
    loaded.hasEnded = false
    setPlace(draft, loaded, place, { status, busyFrom: null, busyTo: null, answerBy: null, ...ending })
    logEvent(draft, event, status, { bookingId: booking.id })
  }
  if (hold !== null) {
    holdHosts(draft, first, hold)
  }
  setTimer(draft, event)
  return others.map((placed) => as(first, placed))
}

/**
 * Ends what bookings have on some dates, because it was given up or a host said no. A call that nobody else booked is
 * cancelled with it. Each booking has a message of its own.
 */
export async function endPlaces(draft: Draft, endings: readonly Ending[], how: How): Promise<void> {
  const { engine, by } = draft
  const ended = endings.map(({ dates, ...opened }) => ({
    ...opened,
    dates: dates.map((loaded) => ({
      loaded,
      before: loaded.ranOut ? { previousStatus: "pending" as const } : statusBefore(loaded)
    }))
  }))
  const byEvent = new Map<string, BookedEvent[]>()
  for (const loaded of endings.flatMap(({ dates }) => dates)) {
    byEvent.set(loaded.event.id, [...(byEvent.get(loaded.event.id) ?? []), loaded])
  }
  const others = new Map(
    await Promise.all(Array.from(byEvent, async ([id, dates]) => [id, await endIn(draft, dates, how)] as const))
  )
  for (const { dates, ...opened } of ended) {
    const { directory, booking } = opened
    // Someone who was asked along hears it once, also when several bookings ended with the event.
    const along = dates.flatMap(({ loaded }) => others.get(loaded.event.id) ?? [])
    dates.forEach(({ loaded }) => others.delete(loaded.event.id))
    send(draft, `booking.${how.status}`, {
      ...aboutBooking(engine, opened, directory, dates, along),
      reason: how.reason,
      endedBy: toEndedBy(directory, booking, by.changedBy, by.userId)
    })
  }
}
