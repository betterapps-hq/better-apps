// The emails guests get, each from one of scheduling's messages. Hosts see changes in the app.
import type { SchedulingEventData } from "@better-apps/scheduling"
import { defineFeature, type BetterAppsEvent } from "better-apps"
// With their extensions, because generating the schema loads this file in Node without a bundler.
import { formatLongDate, formatTime, formatTimes } from "../lib/dates.ts"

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
type Someone = { name: string | null; email: string | null; timeZone: string | null }

/** Such as "Thursday, January 14, 6:00 to 7:30 PM (Europe/London)", in the time zone of whoever reads it. */
function when({ startTime, endTime, timeZone }: Omit<Told, "title">, person: Someone): string {
  const zone = person.timeZone ?? timeZone
  return `${formatLongDate(startTime, zone)}, ${formatTimes(startTime, endTime, zone)} (${zone.replaceAll("_", " ")})`
}

/** Whether the guest did it themselves, so there's nothing to tell them. */
const isTheirs = ({ type }: { type: string }) => type === "attendee"

/** Emails guests about their bookings. */
export function guestEmails(send: SendGuestEmail) {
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
    <Type extends keyof SchedulingEventData>(
      write: (data: SchedulingEventData[Type]) => { subject: string; lines: (string | null)[] } | null
    ) =>
    async (event: BetterAppsEvent) => {
      const data = event.data as SchedulingEventData[Type] & SchedulingEventData["booking.requested"]
      const { booking } = data
      const email = write(data)
      if (email) {
        await tell(event, { bookingId: booking.id, orgId: booking.orgId, person: booking }, email.subject, email.lines)
      }
    }

  const datesOf = ({ booking, events }: Pick<SchedulingEventData["booking.requested"], "booking" | "events">) =>
    events.map((event) => when(event, booking)).join("\n")
  const zoneOf = ({ booking, events }: Pick<SchedulingEventData["booking.requested"], "booking" | "events">) =>
    booking.timeZone ?? events[0]?.timeZone ?? "UTC"
  const titleOf = ({ events }: { events: readonly { title: string }[] }) => events[0]?.title ?? "Your booking"

  return defineFeature({
    id: "guestEmails",
    on: {
      scheduling: {
        "booking.requested": onBooking<"booking.requested">((data) => ({
          subject: `You asked for: ${titleOf(data)}`,
          lines: [datesOf(data), "We’ll email you once it’s confirmed."]
        })),
        "booking.confirmed": onBooking<"booking.confirmed">((data) => ({
          subject: `${data.fromWaitlist ? "You have a seat" : "You’re booked"}: ${titleOf(data)}`,
          lines: [datesOf(data), data.events[0]?.location ?? null]
        })),
        "booking.declined": onBooking<"booking.declined">((data) => ({
          subject: `Not confirmed: ${titleOf(data)}`,
          lines: [datesOf(data), data.reason ?? "We can’t make this time. Pick another one that suits you."]
        })),
        "booking.cancelled": onBooking<"booking.cancelled">((data) =>
          isTheirs(data.endedBy)
            ? null
            : { subject: `Cancelled: ${titleOf(data)}`, lines: [datesOf(data), data.reason] }
        ),
        "booking.rescheduled": onBooking<"booking.rescheduled">((data) => {
          const [moved] = data.events
          return !moved || isTheirs(data.rescheduledBy)
            ? null
            : {
                subject: `Moved: ${moved.title}`,
                lines: [
                  `From ${when({ ...moved, startTime: moved.previousStartTime, endTime: moved.previousEndTime }, data.booking)}\nTo ${when(moved, data.booking)}`,
                  data.reason
                ]
              }
        }),
        "booking.rescheduleRequested": onBooking<"booking.rescheduleRequested">((data) => {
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
        "waitlist.joined": onBooking<"waitlist.joined">((data) => ({
          subject: `You’re on the waitlist: ${titleOf(data)}`,
          lines: [datesOf(data), "We’ll email you when a seat opens."]
        })),
        "waitlist.offered": onBooking<"waitlist.offered">((data) => ({
          subject: `A seat is yours if you want it: ${titleOf(data)}`,
          lines: [
            datesOf(data),
            `Confirm by ${formatTime(data.answerBy, zoneOf(data))}, or it goes to the next person.`
          ]
        })),
        "waitlist.expired": onBooking<"waitlist.expired">((data) => ({
          subject: `No seat this time: ${titleOf(data)}`,
          lines: [
            datesOf(data),
            data.endedBy.rule === "notConfirmed"
              ? "The seat we held for you went to the next person."
              : "It starts soon, and no seat came free."
          ]
        })),
        // One date of a class moved or was cancelled, for everyone on it.
        "event.rescheduled": async (event: BetterAppsEvent) => {
          const { event: moved, people, reason } = event.data as SchedulingEventData["event.rescheduled"]
          const before = { ...moved, startTime: moved.previousStartTime, endTime: moved.previousEndTime }
          for (const person of people) {
            const lines = [`From ${when(before, person)}\nTo ${when(moved, person)}`, reason]
            await tell(event, { ...person, orgId: moved.orgId, person }, `Moved: ${moved.title}`, lines)
          }
        },
        "event.cancelled": async (event: BetterAppsEvent) => {
          const { event: cancelled, people, reason } = event.data as SchedulingEventData["event.cancelled"]
          for (const person of people) {
            const subject = `Cancelled: ${cancelled.title}`
            await tell(event, { ...person, orgId: cancelled.orgId, person }, subject, [when(cancelled, person), reason])
          }
        },
        "series.cancelled": async (event: BetterAppsEvent) => {
          const { series, people, reason } = event.data as SchedulingEventData["series.cancelled"]
          for (const person of people) {
            const subject = `Cancelled: ${series.title}`
            await tell(event, { ...person, orgId: series.orgId, person }, subject, [
              "Every date that was left.",
              reason
            ])
          }
        }
      }
    }
  })
}
