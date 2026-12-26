import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@buildkitgg/shadcn"
import { CalendarClockIcon, CalendarXIcon, EllipsisIcon } from "lucide-react"
import { StatusBadge } from "../components/StatusBadge"
import { formatDateOf } from "../lib/dates"
import type { BookingEntry, BookingEvent } from "../lib/scheduling"
import { bookingStatus } from "./bookingStatus"

interface BookingDatesProps {
  events: readonly BookingEvent[]
  now: Date
  timeZone: string
  /** What the person looking can do with the booking. */
  viewer: BookingEntry["viewer"]
  onMove: (event: BookingEvent) => void
  onCancel: (event: BookingEvent) => void
}

/** Every date in a booking, with how it went or what's up with it. */
export function BookingDates({ events, now, timeZone, viewer, onMove, onCancel }: BookingDatesProps) {
  return (
    <ul className="booking-dates lined" aria-label="Dates">
      {events.map((event) => {
        const { label, tone } = bookingStatus(event, now)
        // The sheet says when the first one is.
        const day = formatDateOf(event.startTime, events[0]!.startTime, now, timeZone)
        // A class's date is everyone's, so its host moves that on the class's own page.
        const canAsk = viewer.canManage && event.eventTypeId !== null && event.canReschedule
        // A request gets its answer first.
        const canChange = !viewer.canDecide && (canAsk || event.canCancel)
        return (
          <li key={event.id} data-off={event.status === "cancelled" || event.status === "declined" || undefined}>
            <span className="grow">{day}</span>
            <StatusBadge tone={tone}>{label}</StatusBadge>
            {canChange ? (
              <DropdownMenu>
                <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`More for ${day}`} />}>
                  <EllipsisIcon />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {canAsk && (
                    <DropdownMenuItem onClick={() => onMove(event)}>
                      <CalendarClockIcon />
                      Ask to move
                    </DropdownMenuItem>
                  )}
                  {event.canCancel && (
                    <DropdownMenuItem variant="destructive" onClick={() => onCancel(event)}>
                      <CalendarXIcon />
                      Cancel this date
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              events.length > 1 && <span className="booking-no-menu" />
            )}
          </li>
        )
      })}
    </ul>
  )
}
