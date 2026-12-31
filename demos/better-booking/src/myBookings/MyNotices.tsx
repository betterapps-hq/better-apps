import { Button } from "@buildkitgg/shadcn"
import { CalendarCheckIcon, CalendarClockIcon, HourglassIcon, TicketIcon } from "lucide-react"
import { announce } from "../lib/announce"
import { formatDay, formatLongDate, formatShortDate, formatTime } from "../lib/dates"
import { hostNames } from "../lib/hosts"
import type { BookingEvent, useBooking } from "../lib/scheduling"
import { firstName } from "../lib/words"
import { Notice } from "../site/Notice"

interface MyNoticesProps {
  open: ReturnType<typeof useBooking>
  /** Whether they just booked it. */
  isNew: boolean
  now: Date
  timeZone: string
  onMove: (event: BookingEvent) => void
  /** Runs once a held seat is theirs, since a class's files come with it. */
  onSeat: () => Promise<void>
}

/** What a guest should know about their booking, and what waits for their answer. */
export function MyNotices({ open, isNew, now, timeZone, onMove, onSeat }: MyNoticesProps) {
  const { booking, events, answer, reschedule, isPending } = open
  const [first] = events
  if (!booking || !first) {
    return null
  }
  const offered = events.filter(({ status }) => status === "offered")
  const asked = events.filter(({ canReschedule, rescheduleRequest }) => canReschedule && rescheduleRequest)

  async function takeSeat(event: BookingEvent) {
    // In a class that's booked as a whole, the seat is for all of it.
    if (await answer({ answer: "yes", eventId: event.bookedAsWhole ? undefined : event.id })) {
      announce("The seat is yours")
      await onSeat()
    }
  }

  async function giveUpSeat(event: BookingEvent) {
    if (await answer({ answer: "no", eventId: event.bookedAsWhole ? undefined : event.id })) {
      announce("The seat goes to the next person")
    }
  }

  async function moveTo(event: BookingEvent, startTime: string) {
    if (await reschedule({ eventId: event.id, startTime })) {
      announce(`Moved to ${formatShortDate(startTime, timeZone)}, ${formatTime(startTime, timeZone)}`)
    }
  }

  async function keep(event: BookingEvent) {
    if (await answer({ answer: "yes", eventId: event.id })) {
      announce(`${formatShortDate(event.startTime, timeZone)} stays as it is`)
    }
  }

  const held = offered[0]?.bookedAsWhole ? offered.slice(0, 1) : offered
  return (
    <>
      {booking.status === "pending" ? (
        <Notice
          icon={HourglassIcon}
          title={`Waiting for ${hostNames(first.hosts)}`}
          about="We’ll email you when it’s confirmed. The time is yours until then."
        />
      ) : (
        isNew &&
        !offered.length &&
        !asked.length && (
          <Notice
            icon={CalendarCheckIcon}
            title={booking.status === "waitlisted" ? "You’re on the waitlist" : "You’re booked"}
            about="We’ve emailed you the details, with a link to this page."
          />
        )
      )}
      {held.map((event) => {
        const answerBy = event.answerBy ?? booking.answerBy
        const day = answerBy && formatDay(answerBy, now, timeZone)
        const what = event.bookedAsWhole ? event.title : formatLongDate(event.startTime, timeZone)
        return (
          <Notice
            key={event.id}
            icon={TicketIcon}
            title={`A seat is yours if you want it: ${what}`}
            about={
              answerBy
                ? `Take it by ${formatTime(answerBy, timeZone)}${day === "Today" ? "" : ` on ${day}`}, or it goes to the next person.`
                : "It goes to the next person if you don’t."
            }
          >
            <Button size="sm" aria-disabled={isPending()} onClick={() => void takeSeat(event)}>
              Take the seat
            </Button>
            <Button variant="outline" size="sm" aria-disabled={isPending()} onClick={() => void giveUpSeat(event)}>
              No, thanks
            </Button>
          </Notice>
        )
      })}
      {asked.map((event) => {
        const { answer: hostAnswer, comment, proposedTime } = event.rescheduleRequest!
        const day = formatShortDate(event.startTime, timeZone)
        const next =
          proposedTime &&
          `${formatShortDate(proposedTime.startTime, timeZone)}, ${formatTime(proposedTime.startTime, timeZone)}`
        const stays = hostAnswer === "maybe"
        return (
          <Notice
            key={event.id}
            icon={CalendarClockIcon}
            title={`${firstName(event.hosts[0]?.name ?? "The host")} would like to move ${day}`}
            about={[
              next && `New time: ${next}.`,
              comment && `“${comment}”`,
              stays ? "It stays where it is until you answer." : "Pick a time that suits you."
            ]
              .filter(Boolean)
              .join(" ")}
          >
            {proposedTime && next && (
              <Button size="sm" aria-disabled={isPending()} onClick={() => void moveTo(event, proposedTime.startTime)}>
                Move to {next}
              </Button>
            )}
            <Button variant="outline" size="sm" onClick={() => onMove(event)}>
              Pick another time
            </Button>
            {stays && (
              <Button variant="outline" size="sm" aria-disabled={isPending()} onClick={() => void keep(event)}>
                Keep {day}
              </Button>
            )}
          </Notice>
        )
      })}
    </>
  )
}
