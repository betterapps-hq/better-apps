import { Button } from "@buildkitgg/shadcn"
import { ChevronUpIcon } from "lucide-react"
import { useState } from "react"
import { DataTable, type Column } from "../components/DataTable"
import { StatusBadge } from "../components/StatusBadge"
import { announce } from "../lib/announce"
import { formatLongDate, formatShortDate, formatTimes } from "../lib/dates"
import type { BookingEvent, useBooking } from "../lib/scheduling"
import { count } from "../lib/words"
import { confirmCancel, confirmLeave } from "./confirmations"
import { myStatus } from "./myStatus"

interface MyDatesProps {
  open: ReturnType<typeof useBooking>
  now: Date
  timeZone: string
  onMove: (event: BookingEvent) => void
}

const columns: Column[] = [
  { title: "Date", width: 140 },
  { title: "Time", width: 180 },
  { title: "Status", width: 200 },
  { title: "Actions", align: "end", isTitleHidden: true }
]

/** A guest's dates, each with what they can do about it. */
export function MyDates({ open, now, timeZone, onMove }: MyDatesProps) {
  const { events, isPending, cancel, answer } = open
  const [isShowingEarlier, setShowingEarlier] = useState(false)
  // The last date that's over stays, and the ones before it fold away.
  const over = events.filter(({ endTime }) => new Date(endTime) <= now).length
  const earlier = isShowingEarlier ? 0 : Math.max(0, over - 1)

  async function cancelDate(event: BookingEvent) {
    const day = formatLongDate(event.startTime, timeZone)
    const others = events.length > 1 ? "Your other dates stay as they are." : "You can book again any time."
    const isSure =
      event.status === "waitlisted"
        ? await confirmLeave(day)
        : await confirmCancel(day, `The time opens up for other people. ${others}`)
    if (isSure && (await cancel({ eventId: event.id }))) {
      announce(`${formatShortDate(event.startTime, timeZone)} is cancelled`)
    }
  }

  async function sayWhether(event: BookingEvent, isComing: boolean) {
    if (await answer({ answer: isComing ? "yes" : "no", eventId: event.id })) {
      announce(isComing ? "See you there" : "Your host knows you can’t make it")
    }
  }

  function actionsOf(event: BookingEvent) {
    const day = formatShortDate(event.startTime, timeZone)
    // Nobody gives up one date of a class that's booked as a whole. They say that they can't make it, until it starts.
    if (event.bookedAsWhole) {
      const isComing = event.answer !== "no"
      return (
        event.status === "confirmed" &&
        new Date(event.startTime) > now && (
          <Button
            variant="ghost"
            size="sm"
            aria-label={`${isComing ? "Can’t make" : "Can make"} ${day}`}
            aria-disabled={isPending()}
            onClick={() => void sayWhether(event, !isComing)}
          >
            {isComing ? "Can’t make it" : "I can make it"}
          </Button>
        )
      )
    }
    const isWaiting = event.status === "waitlisted"
    return (
      <div className="row">
        {event.canReschedule && !isWaiting && (
          <Button variant="outline" size="sm" aria-label={`Move ${day}`} onClick={() => onMove(event)}>
            Move
          </Button>
        )}
        {event.canCancel && (
          <Button
            variant="ghost"
            size="sm"
            aria-label={isWaiting ? `Leave the waitlist for ${day}` : `Cancel ${day}`}
            aria-disabled={isPending()}
            onClick={() => void cancelDate(event)}
          >
            {isWaiting ? "Leave" : "Cancel"}
          </Button>
        )}
      </div>
    )
  }

  return (
    <div className="my-dates">
      {earlier > 0 && (
        <Button variant="ghost" size="sm" className="show-earlier" onClick={() => setShowingEarlier(true)}>
          <ChevronUpIcon />
          Show {count(earlier, "earlier date")}
        </Button>
      )}
      <DataTable
        label="Your dates"
        columns={columns}
        rows={events.slice(earlier).map((event) => {
          const { label, tone } = myStatus(event, now)
          return {
            id: event.id,
            cells: [
              <strong key="day">{formatShortDate(event.startTime, timeZone)}</strong>,
              formatTimes(event.startTime, event.endTime, timeZone),
              <StatusBadge key="status" tone={tone}>
                {label}
              </StatusBadge>,
              actionsOf(event)
            ]
          }
        })}
      />
    </div>
  )
}
