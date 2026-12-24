// What the stand-in's records say, for the server and the pages.
import { dateOf } from "../lib/dates"
import type { BookedDate, Booking, ClassDate, ClassSeries, EventType, Studio } from "./types"

/** What people can book: an event type or a class. */
export type Item = EventType | ClassSeries

export const findItem = ({ eventTypes, classes }: Studio, itemId: string): Item | undefined =>
  [...eventTypes, ...classes].find(({ id }) => id === itemId)

/** The event type or class at an address on the booking page. */
export const findBySlug = ({ eventTypes, classes }: Studio, path: string): Item | undefined =>
  [...eventTypes, ...classes].find(({ slug }) => slug === path)

/** Whether a booked date still counts: it's on, or it's waiting for an answer. */
export const isOn = ({ status }: BookedDate) => status === "confirmed" || status === "pending"

/** One person on one date of a class. */
export interface Seat {
  booking: Booking
  date: BookedDate
}

const seatsWith = (studio: Studio, classId: string, dateIds: readonly string[], status: BookedDate["status"]): Seat[] =>
  studio.bookings
    .filter(({ itemId }) => itemId === classId)
    .flatMap((booking) =>
      booking.dates
        .filter((date) => dateIds.includes(date.id) && date.status === status)
        .map((date) => ({ booking, date }))
    )

/** Who's coming to a class date. */
export const peopleOn = (studio: Studio, classId: string, dateId: string) =>
  seatsWith(studio, classId, [dateId], "confirmed")

/** Who's waiting for a seat on any of these class dates, whoever has waited longest first. */
export const waitingOn = (studio: Studio, classId: string, ...dateIds: readonly string[]) =>
  seatsWith(studio, classId, dateIds, "waitlisted").toSorted((one, other) =>
    (one.date.waitingSince ?? "").localeCompare(other.date.waitingSince ?? "")
  )

export const seatsLeftOn = (studio: Studio, series: ClassSeries, dateId: string) =>
  Math.max(0, series.capacity - peopleOn(studio, series.id, dateId).length)

/** A class's dates that people can still sign up for. */
export const upcomingDates = ({ dates }: ClassSeries, now: string): ClassDate[] =>
  dates.filter(({ isCancelled, start }) => !isCancelled && start > now)

/** Seats left in a class that people join as a whole: as many as its fullest date has. */
export function seatsLeftInClass(studio: Studio, series: ClassSeries, now: string): number {
  const left = upcomingDates(series, now).map(({ id }) => seatsLeftOn(studio, series, id))
  return left.length ? Math.min(...left) : 0
}

/** How many appointments someone hosted, or will host, in a date's month. */
export const hostedInMonth = ({ bookings }: Studio, itemId: string, hostId: string, now: string): number =>
  bookings
    .filter((booking) => booking.itemId === itemId && booking.hostIds.includes(hostId))
    .flatMap(({ dates }) => dates)
    .filter((date) => isOn(date) && dateOf(date.start).slice(0, 7) === now.slice(0, 7)).length

/** A booking's dates, the first one first, however they've moved. */
export const inOrder = (dates: readonly BookedDate[]) =>
  dates.toSorted((one, other) => one.start.localeCompare(other.start))
