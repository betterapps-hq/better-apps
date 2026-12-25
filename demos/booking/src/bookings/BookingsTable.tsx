import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@buildkitgg/shadcn"
import { Link } from "@tanstack/react-router"
import { EllipsisIcon, LinkIcon, PanelRightIcon, XIcon } from "lucide-react"
import { DataTable, type Column } from "../components/DataTable"
import { Person } from "../components/Person"
import { StatusBadge } from "../components/StatusBadge"
import { copyText } from "../lib/copyText"
import { formatDay, formatTime } from "../lib/dates"
import { useAction } from "../lib/useAction"
import { firstName, nounOf } from "../lib/words"
import { cancelBooking, getGuestLink, type BookingRow } from "../scheduling/host.functions"
import { useViewer } from "../session/useViewer"
import { modals } from "../ui"
import { bookingStatus } from "./bookingStatus"
import { cancelMessage } from "./cancelMessage"
import { useAnswer } from "./useAnswer"

const columns: Column[] = [
  { title: "Guest", width: 240 },
  { title: "Event type", width: 156 },
  { title: "When", width: 222 },
  { title: "Host", width: 116 },
  { title: "Status", align: "end" }
]

interface BookingsTableProps {
  rows: readonly BookingRow[]
  now: string
  empty: string
  /** The booking that's open beside the table. */
  openId: string | null
}

export function BookingsTable({ rows, now, empty, openId }: BookingsTableProps) {
  const { people } = useViewer()
  const hostNames = (ids: readonly string[]) =>
    people
      .filter(({ id }) => ids.includes(id))
      .map(({ name }) => firstName(name))
      .join(", ")
  return (
    <DataTable
      label="Bookings"
      columns={columns}
      rowHeight={46}
      empty={empty}
      rows={rows.map((row) => ({
        id: row.dateId,
        isSelected: row.bookingId === openId,
        cells: [
          <Person key="guest" name={row.name}>
            <Link
              to="/bookings"
              search={(previous) => ({ ...previous, booking: row.bookingId })}
              resetScroll={false}
              className="row-link"
            >
              {row.name}
            </Link>
          </Person>,
          row.title,
          `${formatDay(row.start, now)}, ${formatTime(row.start)}`,
          hostNames(row.hostIds),
          <BookingActions key="status" row={row} now={now} />
        ]
      }))}
    />
  )
}

/** A request's answers, or a booking's status with a menu. */
function BookingActions({ row, now }: { row: BookingRow; now: string }) {
  const { run } = useAction()
  const answer = useAnswer(row)
  const { bookingId, dateId, name, title, start, canEdit } = row
  const isUpcoming = row.end > now
  const noun = nounOf(title)

  async function cancel() {
    if (await modals.confirm(cancelMessage({ title, name, starts: [start] }))) {
      await run(() => cancelBooking({ data: { bookingId, dateIds: [dateId] } }), { done: `The ${noun} is cancelled` })
    }
  }

  async function copyLink() {
    const link = await run(() => getGuestLink({ data: { bookingId } }))
    if (link) {
      await copyText(link.value, `${firstName(name)}’s link`)
    }
  }

  if (row.status === "pending" && isUpcoming && canEdit) {
    return (
      <div className="row">
        <Button
          variant="outline"
          size="sm"
          aria-label={`Decline ${name}`}
          aria-disabled={answer.isBusy}
          onClick={() => void answer.decline()}
        >
          Decline
        </Button>
        <Button
          size="sm"
          aria-label={`Confirm ${name}`}
          aria-disabled={answer.isBusy}
          onClick={() => void answer.confirm()}
        >
          Confirm
        </Button>
      </div>
    )
  }
  const { label, tone } = bookingStatus(row, row.isAskedToMove, now)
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
              <Link to="/bookings" search={(previous) => ({ ...previous, booking: bookingId })} resetScroll={false} />
            }
          >
            <PanelRightIcon />
            Open
          </DropdownMenuItem>
          {canEdit && (
            <DropdownMenuItem onClick={() => void copyLink()}>
              <LinkIcon />
              Copy guest link
            </DropdownMenuItem>
          )}
          {canEdit && isUpcoming && row.status === "confirmed" && (
            <DropdownMenuItem variant="destructive" onClick={() => void cancel()}>
              <XIcon />
              Cancel {noun}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
