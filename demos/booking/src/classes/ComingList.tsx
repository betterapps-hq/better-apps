import { Button } from "@buildkitgg/shadcn"
import { Person } from "../components/Person"
import { useAttendees, useBookings, type CalendarEvent } from "../lib/scheduling"

interface ComingListProps {
  event: Pick<CalendarEvent, "id" | "startTime" | "data">
  /** Whether the person looking sees more than names. */
  canSeeAll: boolean
}

/** Who's coming to a date, with what they answered or their address. */
export function ComingList({ event: { id, startTime, data }, canSeeAll }: ComingListProps) {
  const { attendees, state, hasMore, loadMore } = useAttendees({ eventId: id }, { limit: 100 })
  // What people filled in is on their bookings.
  const { bookings } = useBookings(
    canSeeAll && data?.question ? { eventId: id, from: startTime, status: "confirmed", limit: 100 } : null
  )
  const answers = new Map(bookings.map(({ booking }) => [booking.id, booking.additionalFields?.answer]))
  if (!attendees.length) {
    return <p className="muted">{state === "ready" ? "Nobody yet." : "Loading"}</p>
  }
  return (
    <div className="stack gap-3">
      <ul className="stack gap-1">
        {attendees.map(({ id: attendeeId, bookingId, name, email, attended }) => (
          <li key={attendeeId} className="class-seat">
            <Person name={name ?? email ?? "Someone"} about={answers.get(bookingId ?? "") ?? email} />
            {attended !== null && <span className="muted push">{attended ? "Came" : "Didn’t come"}</span>}
          </li>
        ))}
      </ul>
      {hasMore && (
        <Button variant="outline" size="sm" onClick={() => void loadMore()}>
          Show more
        </Button>
      )}
    </div>
  )
}
