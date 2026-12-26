// What the app hears, made of the same records the calls return, with everything in them.
import { isPresent, type Engine } from "./engine.js"
import {
  as,
  isWhole,
  isPartOfIt,
  type BookedEvent,
  type Directory,
  type LoadedBooking,
  type LoadedEvent,
  type LoadedSeries,
  type Placed
} from "./load.js"
import { whyNotLeave } from "./notice.js"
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

/**
 * The same for what's about someone's booking of a series as a whole, or about the series. They can give up all of it.
 */
function toMember(engine: Engine, first: BookedEvent, events: readonly BookedEvent[]): Person {
  const { booking } = first
  const person = toPerson(engine, first)
  const series = events.map((event) => event.series?.series).find(isPresent)
  if (!isWhole(booking) || !series) {
    return person
  }
  const isOpen = series.status === "scheduled" && isPartOfIt(booking)
  const refusal = isOpen ? whyNotLeave({ booking, series, events }, { now: engine.now, isStaff: false }) : null
  return { ...person, canCancel: isOpen && refusal === null }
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
  const [one, ...rest] = [toMember(engine, first, dates), ...others.map((date) => toPerson(engine, date))] as const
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
    booking: toBooking(loaded, directory),
    events: events.map((event) => ({
      ...toBookingEvent(event.loaded, directory, { now: engine.now }),
      ...event.before
    })),
    people: [
      ...(first ? [toMember(engine, first.loaded, loaded.events)] : []),
      ...others.map((one) => toPerson(engine, one))
    ]
  }
}

/** The same for people who got a place. It says whether each of these dates had them on its waitlist first. */
export const aboutConfirmed = (
  ...asked: Parameters<typeof aboutBooking<{ previousStatus: BookingStatus | null }>>
) => ({
  ...aboutBooking(...asked),
  fromWaitlist: asked[3].every(({ loaded }) => loaded.place.waitNumber !== null)
})

/** What a message about someone on a waitlist has. Nobody else has to hear it. */
export function aboutWaiting(
  engine: Engine,
  loaded: LoadedBooking,
  directory: Directory,
  dates: readonly BookedEvent[]
): Pick<ReturnType<typeof aboutBooking>, "booking" | "events"> {
  const about = dates.map((date) => ({ loaded: date, before: {} }))
  const { booking, events } = aboutBooking(engine, loaded, directory, about)
  return { booking, events }
}

/** The status someone had, for a message that ends or starts a place. For one that just ran out, it's what it was. */
export const statusBefore = (loaded: BookedEvent): { previousStatus: BookingStatus } => ({
  previousStatus: loaded.ranOut ?? toPlaceStatus(loaded).status
})
