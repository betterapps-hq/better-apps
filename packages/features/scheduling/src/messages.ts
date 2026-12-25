// What the app hears, made of the same records the calls return, with everything in them.
import type { Engine } from "./engine.js"
import {
  as,
  type BookedEvent,
  type Directory,
  type LoadedBooking,
  type LoadedEvent,
  type LoadedSeries,
  type Placed
} from "./load.js"
import type { BookingStatus, EventSeries, Person, PersonInSeries, ScheduledEvent } from "./records.js"
import { firstStatus, toBooking, toBookingEvent, toEvent, toPlaceStatus, toRights, toSeries } from "./views.js"

function toPerson({ now }: Engine, loaded: BookedEvent): Person {
  const { id, userId, name, email, timeZone, additionalFields } = loaded.booking
  return {
    bookingId: id,
    userId,
    name,
    email,
    timeZone,
    status: toPlaceStatus(loaded).status,
    answer: loaded.place.answer,
    additionalFields,
    ...toRights(loaded, { now, isStaff: false })
  }
}

/** What a message about an event has: the event, and everyone to tell besides its hosts. */
export function aboutEvent(
  engine: Engine,
  loaded: LoadedEvent,
  directory: Directory,
  people: readonly Placed[]
): { event: ScheduledEvent; people: Person[] } {
  return {
    event: toEvent(loaded, directory),
    people: people.map((placed) => toPerson(engine, as(loaded, placed)))
  }
}

/** Someone to tell about several dates of a series at once, with the ones they're in. */
export function toPersonIn(engine: Engine, dates: readonly [BookedEvent, ...BookedEvent[]]): PersonInSeries {
  const [first, ...others] = dates
  const [one, ...rest] = [toPerson(engine, first), ...others.map((date) => toPerson(engine, date))] as const
  const all = [one, ...rest]
  const status = firstStatus(all.map((person) => person.status))
  return {
    ...(all.find((person) => person.status === status) ?? one),
    canReschedule: all.some(({ canReschedule }) => canReschedule),
    canCancel: all.some(({ canCancel }) => canCancel),
    eventIds: dates.map(({ event }) => event.id)
  }
}

/** What a message about a series has: the series, the dates it's about, and everyone to tell besides its hosts. */
export function aboutSeries(
  loaded: LoadedSeries,
  dates: readonly Pick<LoadedEvent, "event">[],
  directory: Directory
): { series: EventSeries; eventIds: string[]; people: PersonInSeries[] } {
  return { series: toSeries(loaded, directory), eventIds: dates.map(({ event }) => event.id), people: [] }
}

/**
 * What a message about a booking has. `events` are the ones it's about, each with what was there before. `others` are
 * the people who were asked along to them, when it's about them too.
 */
export function aboutBooking<Before extends object>(
  engine: Engine,
  loaded: LoadedBooking,
  directory: Directory,
  events: readonly { loaded: BookedEvent; before: Before }[],
  others: readonly BookedEvent[] = []
) {
  const [first] = events
  return {
    booking: toBooking(loaded),
    events: events.map((event) => ({
      ...toBookingEvent(event.loaded, directory, { now: engine.now }),
      ...event.before
    })),
    people: [...(first ? [first.loaded] : []), ...others].map((one) => toPerson(engine, one))
  }
}

/** The status someone had, for a message that ends or starts a place. */
export const statusBefore = (loaded: BookedEvent): { previousStatus: BookingStatus } => ({
  previousStatus: toPlaceStatus(loaded).status
})
