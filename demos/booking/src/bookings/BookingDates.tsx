import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@buildkitgg/shadcn"
import { CalendarClockIcon, CalendarXIcon, EllipsisIcon } from "lucide-react"
import { StatusBadge } from "../components/StatusBadge"
import { formatDay } from "../lib/dates"
import { nounOf } from "../lib/words"
import type { BookingDetails } from "../scheduling/host.functions"
import { bookingStatus } from "./bookingStatus"

interface BookingDatesProps {
  booking: BookingDetails
  onMove: (dateId: string) => void
  onCancel: (dateId: string) => void
}

/** Every date in a booking, with how it went or what's up with it. */
export function BookingDates({ booking, onMove, onCancel }: BookingDatesProps) {
  const { dates, now, title, canEdit } = booking
  const noun = nounOf(title)
  return (
    <ul className="booking-dates lined" aria-label="Dates">
      {dates.map((date) => {
        const { label, tone } = bookingStatus(date, date.moveRequest !== null, now)
        const canChange = canEdit && date.end > now && date.status === "confirmed"
        const day = formatDay(date.start, now)
        return (
          <li key={date.id} data-off={date.status === "cancelled" || date.status === "declined" || undefined}>
            <span className="grow">{day}</span>
            <StatusBadge tone={tone}>{label}</StatusBadge>
            {canChange ? (
              <DropdownMenu>
                <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`More for ${day}`} />}>
                  <EllipsisIcon />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onClick={() => onMove(date.id)}>
                    <CalendarClockIcon />
                    Ask to move
                  </DropdownMenuItem>
                  <DropdownMenuItem variant="destructive" onClick={() => onCancel(date.id)}>
                    <CalendarXIcon />
                    Cancel {noun}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              dates.length > 1 && <span className="booking-no-menu" />
            )}
          </li>
        )
      })}
    </ul>
  )
}
