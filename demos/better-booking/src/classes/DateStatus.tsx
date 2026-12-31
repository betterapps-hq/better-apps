import { Button } from "@buildkitgg/shadcn"
import { Link } from "@tanstack/react-router"
import { isSameDay } from "date-fns"
import { StatusBadge } from "../components/StatusBadge"
import { inZone } from "../lib/dates"
import type { CalendarEvent } from "../lib/scheduling"
import { describeSeats } from "../lib/seats"

/** What stands out about one date of a class, or the way to check people in when it's today. */
export function DateStatus({ event, now }: { event: CalendarEvent; now: Date }) {
  const { id, seriesId, status, startTime, endTime, timeZone, seatsLeft, viewer } = event
  if (status === "cancelled") {
    return <StatusBadge tone="destructive">Cancelled</StatusBadge>
  }
  if (seriesId && viewer.canManage && isSameDay(inZone(startTime, timeZone), inZone(now, timeZone))) {
    return (
      <Button
        variant="outline"
        size="sm"
        nativeButton={false}
        render={<Link to="/classes/$id/check-in/$dateId" params={{ id: seriesId, dateId: id }} />}
      >
        Check in
      </Button>
    )
  }
  if (new Date(endTime) <= now) {
    return <StatusBadge tone="neutral">Over</StatusBadge>
  }
  return seatsLeft === 0 ? <StatusBadge tone="warning">{describeSeats(event)}</StatusBadge> : null
}
