// The emails guests get, each from one of scheduling's messages. Hosts see changes in the app.
import type { SchedulingEventData } from "@better-apps/scheduling"
import { defineFeature, type BetterAppsEvent, type EventHandlers } from "better-apps"
import { isEqual } from "es-toolkit"
// With their extensions, because generating the schema loads this file in Node without a bundler.
import { formatLongDate, formatTime, formatTimes } from "../lib/dates.ts"
import { describePlaceChange, describePlaceChanges, describePlaces, roomIdsOf } from "../locations/describeRoom.ts"
import { everyPage } from "./everyPage.ts"
import type { ReadApi, ReadRooms } from "./locations.ts"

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

/** What an email says, or `null` when there's nothing to tell. */
type Written = { subject: string; lines: (string | null)[] } | null

/** Emails guests about their bookings, with where they go. */
export function guestEmails(send: SendGuestEmail, readApi: ReadApi, readRooms: ReadRooms) {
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
  /** Where a date or a class is now, or `null` when its place didn't change. */
  async function newPlaceOf(
    { changed }: { changed: string[] },
    { title, resourceIds: [roomId], location }: { title: string; resourceIds: string[]; location: string | null }
  ) {
    if (!changed.includes("resourceIds") && !changed.includes("location")) {
      return null
    }
    const room = (roomId && (await readRooms([roomId]))[roomId]) || null
    return room
      ? { room, subject: `New room: ${title}`, how: room.location.directions || null }
      : { room, subject: `New place: ${title}`, how: location ?? "We’ll tell you where soon." }
  }
  const titleOf = ({ events }: { events: readonly { title: string }[] }) => events[0]?.title ?? "Your booking"

  return defineFeature({
    id: "guestEmails",
    on: {
      scheduling: {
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
          isTheirs(data.endedBy)
            ? null
            : { subject: `Cancelled: ${titleOf(data)}`, lines: [datesOf(data), data.reason] }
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
          lines: [
            datesOf(data),
            `Confirm by ${formatTime(data.answerBy, zoneOf(data))}, or it goes to the next person.`
          ]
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
            const place = await newPlaceOf(event.data, back)
            for (const person of place ? people.filter(isComing) : []) {
              const { room, subject, how } = place!
              const lines = [describePlaceChange({ ...back, timeZone: person.timeZone ?? back.timeZone, room }), how]
              await tell(event, { ...person, orgId: back.orgId, person }, subject, lines)
            }
            return
          }
          for (const person of people) {
            // In a class that's booked as a whole, people who wait for a seat still do.
            const kept = person.status === "confirmed" ? "seat" : "place on the waitlist"
            const lines = [
              when(back, person),
              `This date was cancelled. It’s back on, and you still have your ${kept}.`
            ]
            await tell(event, { ...person, orgId: back.orgId, person }, `Back on: ${back.title}`, lines)
          }
        },
        // The dates of a class are in another place. One that has its own stays there, and people can be on some of them.
        "series.updated": async (event) => {
          const { series, people } = event.data
          const { id: seriesId, title, orgId, resourceIds, location } = series
          const place = await newPlaceOf(event.data, series)
          if (!place) {
            return
          }
          const { scheduling } = await readApi()
          const pages = await everyPage((cursor) => scheduling.listEvents({ seriesId, limit: 100, cursor }))
          const dates = pages.flatMap(({ events }) => events)
          const moved = dates.filter((date) => isEqual(date.resourceIds, resourceIds) && date.location === location)
          for (const person of people.filter(isComing)) {
            const own = moved.filter(({ id }) => person.eventIds.includes(id)).map(({ startTime }) => startTime)
            const [startTime] = own
            if (startTime) {
              const change = { title, timeZone: person.timeZone ?? series.timeZone, room: place.room }
              const where =
                own.length === 1
                  ? describePlaceChange({ ...change, startTime })
                  : describePlaceChanges({ ...change, dates: own.length === dates.length ? null : own })
              await tell(event, { ...person, orgId, person }, place.subject, [where, place.how])
            }
          }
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
            await tell(event, { ...person, orgId: series.orgId, person }, subject, [
              "Every date that was left.",
              reason
            ])
          }
        }
      } satisfies EventHandlers<SchedulingEventData>
    }
  })
}
