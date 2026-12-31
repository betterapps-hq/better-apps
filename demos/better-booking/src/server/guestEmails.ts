// The emails guests get, each from one of scheduling's messages. Hosts see changes in the app.
import type { SchedulingEventData } from "@better-apps/scheduling"
import { groupBy } from "@buildkitgg/typescript-utils"
import type { BetterAppsEvent, EventHandlers } from "better-apps"
import { formatLongDate, formatTime, formatTimes } from "../lib/dates"
import { describePlaceChange, describePlaces, roomIdsOf } from "../locations/describeRoom"
import type { ReadRooms } from "./locations"

export interface GuestEmail {
  /** The booking it's about. */
  bookingId: string
  orgId: string
  to: { name: string; email: string }
  subject: string
  /** Under the greeting, one paragraph each. */
  lines: string[]
}

export type SendGuestEmail = (email: GuestEmail) => Promise<void>
export type CloseGuestLinks = (bookingId: string) => Promise<void>

export interface GuestEmailOptions {
  send: SendGuestEmail
  /** Turns off the links in a booking's earlier emails. */
  closeLinks: CloseGuestLinks
  readRooms: ReadRooms
}

/** What an event in a message has that an email says. */
type Told = { title: string; startTime: string; endTime: string; timeZone: string }
/** What every message about a booking has. */
type AboutBooking = Pick<SchedulingEventData["booking.requested"], "booking" | "events">
type Someone = { name: string | null; email: string | null; timeZone: string | null }

/** Such as "Thursday, January 14, 6:00 to 7:30 PM (Europe/London)", in the time zone of whoever reads it. */
function when({ startTime, endTime, timeZone }: Omit<Told, "title">, person: Someone): string {
  const zone = person.timeZone ?? timeZone
  return `${formatLongDate(startTime, zone)}, ${formatTimes(startTime, endTime, zone)} (${zone.replaceAll("_", " ")})`
}

/** Whether someone has a place, so they have to know where it is. */
const isComing = ({ status }: { status: string }) => status === "confirmed"

/** Whether the guest did it themselves, so there's nothing to tell them. */
const isTheirs = ({ type }: { type: string }) => type === "attendee"

/** Whether a date is in another room, or somewhere else. */
const isElsewhere = ({ changed }: { changed: readonly string[] }) =>
  changed.includes("resourceIds") || changed.includes("location")

/** Dates of something that are in another place now, and everyone who hears about them. */
interface MovedDates extends Pick<Told, "title" | "timeZone"> {
  orgId: string | null
  location: string | null
  dates: readonly { id: string; startTime: string; resourceIds: string[] }[]
  /** With the dates each of them is on. */
  people: readonly (Someone & { bookingId: string; status: string; eventIds: string[] })[]
}

/** What an email says, or `null` when there's nothing to tell. */
type Written = { subject: string; lines: (string | null)[] } | null

/** Emails guests about their bookings, with where they go. */
export function guestEmails({ send, closeLinks, readRooms }: GuestEmailOptions) {
  /** Tells one person, unless nobody knows their address or the change was marked silent. */
  async function tell(
    { silent }: BetterAppsEvent,
    about: { bookingId: string; orgId: string | null; person: Someone },
    subject: string,
    lines: (string | null)[]
  ): Promise<void> {
    const { bookingId, orgId, person } = about
    if (!silent && orgId && person.email) {
      const to = { name: person.name ?? person.email, email: person.email }
      await send({ bookingId, orgId, to, subject, lines: lines.filter((line) => line !== null) })
    }
  }

  /** Handles a message about one booking and some of its dates. */
  const onBooking =
    <Data extends AboutBooking>(write: (data: Data) => Written | Promise<Written>) =>
    async (event: BetterAppsEvent<Data>) => {
      const { booking } = event.data
      const email = await write(event.data)
      if (email) {
        await tell(event, { bookingId: booking.id, orgId: booking.orgId, person: booking }, email.subject, email.lines)
      }
    }

  const datesOf = ({ booking, events }: AboutBooking) => events.map((event) => when(event, booking)).join("\n")
  const zoneOf = ({ booking, events }: AboutBooking) => booking.timeZone ?? events[0]?.timeZone ?? "UTC"
  const placesOf = async (data: AboutBooking) =>
    describePlaces(data.events, await readRooms(roomIdsOf(data.events)), zoneOf(data))

  /** Tells the people who are coming where their dates are now, in one email each. */
  async function tellPlaces(
    event: BetterAppsEvent,
    { title, timeZone, orgId, location, dates, people }: MovedDates
  ): Promise<void> {
    const rooms = await readRooms(roomIdsOf(dates))
    for (const person of people.filter(isComing)) {
      const own = dates.filter(({ id }) => person.eventIds.includes(id))
      const places = Object.entries(groupBy(own, ({ resourceIds }) => resourceIds[0] ?? "")).map(([roomId, there]) => {
        const room = rooms[roomId] ?? null
        const change = { title, dates: there.map(({ startTime }) => startTime), timeZone: person.timeZone ?? timeZone }
        return {
          subject: `${room ? "New room" : "New place"}: ${title}`,
          lines: [
            describePlaceChange({ ...change, room }),
            room ? room.location.directions || null : (location ?? "We’ll tell you where soon.")
          ]
        }
      })
      const [first] = places
      if (first) {
        await tell(
          event,
          { ...person, orgId, person },
          first.subject,
          places.flatMap(({ lines }) => lines)
        )
      }
    }
  }

  const titleOf = ({ events }: { events: readonly { title: string }[] }) => events[0]?.title ?? "Your booking"

  const onNewAddress = onBooking((data) =>
    data.events.length === 0
      ? null
      : {
          subject: `Your booking: ${titleOf(data)}`,
          lines: [datesOf(data), "We’ll send anything new about it to this address."]
        }
  )

  return {
    // The earlier emails went to another address, maybe someone else's, and their link would still open the booking.
    "booking.updated": async (event) => {
      if (event.data.changed.includes("email")) {
        await closeLinks(event.data.booking.id)
        await onNewAddress(event)
      }
    },
    "booking.requested": onBooking((data) => ({
      subject: `You asked for: ${titleOf(data)}`,
      lines: [datesOf(data), "We’ll email you once it’s confirmed."]
    })),
    "booking.confirmed": onBooking(async (data) => ({
      subject: `${data.fromWaitlist ? "You have a seat" : "You’re booked"}: ${titleOf(data)}`,
      lines: [datesOf(data), await placesOf(data)]
    })),
    "booking.declined": onBooking((data) => ({
      subject: `Not confirmed: ${titleOf(data)}`,
      lines: [datesOf(data), data.reason ?? "We can’t make this time. Pick another one that suits you."]
    })),
    "booking.cancelled": onBooking((data) =>
      isTheirs(data.endedBy) ? null : { subject: `Cancelled: ${titleOf(data)}`, lines: [datesOf(data), data.reason] }
    ),
    "booking.rescheduled": onBooking(async (data) => {
      const [moved] = data.events
      return !moved || isTheirs(data.rescheduledBy)
        ? null
        : {
            subject: `Moved: ${moved.title}`,
            lines: [
              `From ${when({ ...moved, startTime: moved.previousStartTime, endTime: moved.previousEndTime }, data.booking)}\nTo ${when(moved, data.booking)}`,
              await placesOf(data),
              data.reason
            ]
          }
    }),
    "booking.rescheduleRequested": onBooking((data) => {
      const { answer, comment, proposedTime, booking } = data
      const [event] = data.events
      return !event || answer === "yes"
        ? null
        : {
            subject: `Can we move this? ${event.title}`,
            lines: [
              `From ${when(event, booking)}`,
              proposedTime && `To ${when({ ...proposedTime, timeZone: event.timeZone }, booking)}`,
              comment,
              answer === "maybe" ? "It stays where it is until you answer." : "Pick another time that suits you."
            ]
          }
    }),
    "waitlist.joined": onBooking((data) => ({
      subject: `You’re on the waitlist: ${titleOf(data)}`,
      lines: [datesOf(data), "We’ll email you when a seat opens."]
    })),
    "waitlist.offered": onBooking((data) => ({
      subject: `A seat is yours if you want it: ${titleOf(data)}`,
      lines: [datesOf(data), `Confirm by ${formatTime(data.answerBy, zoneOf(data))}, or it goes to the next person.`]
    })),
    "waitlist.expired": onBooking((data) => ({
      subject: `No seat this time: ${titleOf(data)}`,
      lines: [
        datesOf(data),
        data.endedBy.rule === "notConfirmed"
          ? "The seat we held for you went to the next person."
          : "It starts soon, and no seat came free."
      ]
    })),
    // A cancelled date is on again, or it's in another place. When its time changed too, the message about that says so.
    "event.updated": async (event) => {
      const { event: back, people, changed } = event.data
      const isMoved = changed.includes("startTime") || changed.includes("endTime")
      if (isMoved) {
        return
      }
      if (!changed.includes("status")) {
        if (isElsewhere(event.data)) {
          const everyone = people.map((person) => ({ ...person, eventIds: [back.id] }))
          await tellPlaces(event, { ...back, dates: [back], people: everyone })
        }
        return
      }
      for (const person of people) {
        // In a class that's booked as a whole, people who wait for a seat still do.
        const kept = person.status === "confirmed" ? "seat" : "place on the waitlist"
        const lines = [when(back, person), `This date was cancelled. It’s back on, and you still have your ${kept}.`]
        await tell(event, { ...person, orgId: back.orgId, person }, `Back on: ${back.title}`, lines)
      }
    },
    // Dates of a class are in another place, and people can be on some of them.
    "series.updated": async (event) => {
      const { series, events, people } = event.data
      await tellPlaces(event, { ...series, dates: events.filter(isElsewhere), people })
    },
    // One date of a class moved or was cancelled, for everyone on it.
    "event.rescheduled": async (event) => {
      const { event: moved, people, reason } = event.data
      const before = { ...moved, startTime: moved.previousStartTime, endTime: moved.previousEndTime }
      const place = describePlaces([moved], await readRooms(moved.resourceIds), moved.timeZone)
      for (const person of people) {
        const lines = [`From ${when(before, person)}\nTo ${when(moved, person)}`, place, reason]
        await tell(event, { ...person, orgId: moved.orgId, person }, `Moved: ${moved.title}`, lines)
      }
    },
    "event.cancelled": async (event) => {
      const { event: cancelled, people, reason } = event.data
      for (const person of people) {
        const subject = `Cancelled: ${cancelled.title}`
        await tell(event, { ...person, orgId: cancelled.orgId, person }, subject, [when(cancelled, person), reason])
      }
    },
    "series.cancelled": async (event) => {
      const { series, people, reason } = event.data
      for (const person of people) {
        const subject = `Cancelled: ${series.title}`
        await tell(event, { ...person, orgId: series.orgId, person }, subject, ["Every date that was left.", reason])
      }
    }
  } satisfies EventHandlers<SchedulingEventData>
}
