import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@buildkitgg/shadcn"
import { Link } from "@tanstack/react-router"
import { EllipsisIcon, LinkIcon, PanelRightIcon, XIcon } from "lucide-react"
import { DataTable, type Column } from "../components/DataTable"
import { Person } from "../components/Person"
import { StatusBadge } from "../components/StatusBadge"
import { announce } from "../lib/announce"
import { copyText } from "../lib/copyText"
import { formatDay, formatTime } from "../lib/dates"
import type { BookingEntry, BookingEvent, useBookings } from "../lib/scheduling"
import { useAction } from "../lib/useAction"
import { useRefusal } from "../lib/useRefusal"
import { firstName, joinNames } from "../lib/words"
import { getGuestLink } from "./bookings.functions"
import { bookingStatus } from "./bookingStatus"
import { confirmCancel, confirmDecline } from "./confirmations"

const columns: Column[] = [
  { title: "Guest", width: 210 },
  { title: "Booked", width: 136 },
  { title: "When", width: 290 },
  { title: "Host", width: 110 },
  { title: "Status", align: "end" }
]

interface BookingsTableProps {
  list: ReturnType<typeof useBookings>
  /** Which of a booking's dates its row is about. */
  dateOf: (events: readonly BookingEvent[]) => BookingEvent | undefined
  now: Date
  timeZone: string
  empty: string
  /** The booking that's open beside the table. */
  openId: string | null
}

export function BookingsTable({ list, dateOf, now, timeZone, empty, openId }: BookingsTableProps) {
  return (
    <DataTable
      label="Bookings"
      columns={columns}
      rowHeight={46}
      empty={empty}
      rows={list.bookings.flatMap((entry) => {
        const { booking, events } = entry
        const event = dateOf(events)
        if (!event) {
          return []
        }
        const name = booking.name ?? "Someone"
        const more = events.length > 1 ? `, 1 of ${events.length} dates` : ""
        return {
          id: booking.id,
          isSelected: booking.id === openId,
          cells: [
            <Person key="guest" name={name}>
              <Link
                to="/bookings"
                search={(previous) => ({ ...previous, booking: booking.id })}
                resetScroll={false}
                className="row-link"
              >
                {name}
              </Link>
            </Person>,
            event.title,
            <span key="when">
              {formatDay(event.startTime, now, timeZone)}, {formatTime(event.startTime, timeZone)}
              {more && <span className="muted">{more}</span>}
            </span>,
            joinNames(event.hosts.flatMap((host) => (host.name ? firstName(host.name) : []))),
            <BookingActions key="status" list={list} entry={entry} event={event} now={now} />
          ]
        }
      })}
    />
  )
}

interface BookingActionsProps {
  list: ReturnType<typeof useBookings>
  entry: BookingEntry
  event: BookingEvent
  now: Date
}

/** A request's answers, or a booking's status with a menu. */
function BookingActions({ list, entry, event, now }: BookingActionsProps) {
  const { booking, events, viewer } = entry
  const { writeError, run } = useAction()
  useRefusal(writeError)
  const name = booking.name ?? "Someone"
  const isPending = list.isPending(booking.id)

  async function decline() {
    if ((await confirmDecline(name)) && (await list.decline(booking))) {
      announce(`${name} is declined`)
    }
  }

  async function confirm() {
    if (await list.confirm(booking)) {
      announce(`${name} is booked`)
    }
  }

  async function cancel() {
    const what = events.length === 1 ? `${name}’s booking` : `every date that’s left for ${name}`
    if ((await confirmCancel(name, what)) && (await list.cancel(booking))) {
      announce("Cancelled")
    }
  }

  const copyLink = () =>
    run(async () => {
      const link = await getGuestLink({ data: { bookingId: booking.id } })
      if (link) {
        await copyText(link, `${firstName(name)}’s link`)
      }
    })

  if (viewer.canDecide) {
    return (
      <div className="row">
        <Button
          variant="outline"
          size="sm"
          aria-label={`Decline ${name}`}
          aria-disabled={isPending}
          onClick={() => void decline()}
        >
          Decline
        </Button>
        <Button size="sm" aria-label={`Confirm ${name}`} aria-disabled={isPending} onClick={() => void confirm()}>
          Confirm
        </Button>
      </div>
    )
  }
  const { label, tone } = bookingStatus(event, now)
  return (
    <div className="row">
      <StatusBadge tone={tone}>{label}</StatusBadge>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`More for ${name}`} />}>
          <EllipsisIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem
            render={
              <Link to="/bookings" search={(previous) => ({ ...previous, booking: booking.id })} resetScroll={false} />
            }
          >
            <PanelRightIcon />
            Open
          </DropdownMenuItem>
          {viewer.canManage && (
            <DropdownMenuItem onClick={() => void copyLink()}>
              <LinkIcon />
              Copy guest link
            </DropdownMenuItem>
          )}
          {viewer.canCancel && (
            <DropdownMenuItem variant="destructive" onClick={() => void cancel()}>
              <XIcon />
              Cancel booking
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
