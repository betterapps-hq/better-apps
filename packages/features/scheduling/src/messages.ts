// What the app hears, made of the same records the calls return, with everything in them.
import type { Engine } from "./engine.js"
import { isBooked, isIn, type BookedEvent, type Directory, type LoadedBooking, type LoadedEvent } from "./load.js"
import type { BookingStatus, Person } from "./records.js"
import { toBooking, toBookingEvent, toEvent, toPlaceStatus } from "./views.js"

function toPerson({ now }: Engine, loaded: BookedEvent, directory: Directory): Person {
  const { id, userId, name, email, timeZone, additionalFields } = loaded.booking
  const { canReschedule, canCancel } = toBookingEvent(loaded, directory, { now })
  return {
    bookingId: id,
    userId,
    name,
    email,
    timeZone,
    status: toPlaceStatus(loaded).status,
    additionalFields,
    canReschedule,
    canCancel
  }
}

/** What a message about an event has: the event, and everyone to tell besides its hosts. */
export function aboutEvent(
  engine: Engine,
  loaded: LoadedEvent,
  directory: Directory,
  isToldTo: (loaded: BookedEvent) => boolean = ({ place }) => isIn(place)
) {
  return {
    event: toEvent(loaded, directory),
    people: isBooked(loaded) && isToldTo(loaded) ? [toPerson(engine, loaded, directory)] : []
  }
}

/** What a message about a booking has. `events` are the ones it's about, each with what was there before. */
export function aboutBooking<Before extends object>(
  engine: Engine,
  loaded: LoadedBooking,
  directory: Directory,
  events: readonly { loaded: BookedEvent; before: Before }[]
) {
  const [first] = events
  return {
    booking: toBooking(loaded),
    events: events.map((event) => ({
      ...toBookingEvent(event.loaded, directory, { now: engine.now }),
      ...event.before
    })),
    people: first ? [toPerson(engine, first.loaded, directory)] : []
  }
}

/** The status someone had, for a message that ends or starts a place. */
export const statusBefore = (loaded: BookedEvent): { previousStatus: BookingStatus } => ({
  previousStatus: toPlaceStatus(loaded).status
})
