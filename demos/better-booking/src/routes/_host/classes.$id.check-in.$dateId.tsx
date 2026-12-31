import { Button, Checkbox } from "@buildkitgg/shadcn"
import { createFileRoute, Link } from "@tanstack/react-router"
import { UserPlusIcon } from "lucide-react"
import { useState } from "react"
import { AddPersonDialog } from "../../classes/AddPersonDialog"
import { LoadError } from "../../components/LoadError"
import { Person } from "../../components/Person"
import { formatDay, formatShortDate, formatTime } from "../../lib/dates"
import { useAttendees, useEvent, useSeries } from "../../lib/scheduling"
import { getClassTitle } from "../../lib/titles.functions"
import { useEveryPage } from "../../lib/useEveryPage"
import { useNow } from "../../lib/useNow"
import { useRefusal } from "../../lib/useRefusal"

export const Route = createFileRoute("/_host/classes/$id/check-in/$dateId")({
  loader: ({ params: { id } }) => getClassTitle({ data: { id } }),
  head: ({ loaderData }) => ({ meta: [{ title: `Check in, ${loaderData ?? "class"} | Better Booking` }] }),
  component: CheckInPage
})

function CheckInPage() {
  const { id, dateId } = Route.useParams()
  const title = Route.useLoaderData()
  const now = useNow()
  const date = useEvent(dateId)
  const series = useSeries(id)
  const people = useEveryPage(useAttendees({ eventId: dateId }, { status: "confirmed", limit: 100 }))
  const [isAdding, setAdding] = useState(false)
  useRefusal(people.writeError)
  const { event, viewer } = date
  const { attendees, counts, mark, isPending } = people
  // Someone who walks in to a class that's signed up for as a whole joins the whole of it.
  const joined = event?.bookedAsWhole ? series : date
  const loaded = [date, series, people]

  /** Gives someone at the door a seat, also when it's full, and marks them as here. */
  async function add(person: { name: string; email?: string }) {
    const added = await joined.book({ person, allowConflicts: true, additionalFields: {} })
    const [first] = added?.events ?? []
    if (!added || !first) {
      return null
    }
    // Once this date has started, joining the whole class is for the dates after it.
    if (first.id !== dateId) {
      return { from: `from ${formatShortDate(first.startTime, first.timeZone)}` }
    }
    await mark({ bookingId: added.booking.id }, true)
    return { from: "today" }
  }

  return (
    <div className="check-in">
      <header>
        <h1>
          <Link to="/classes/$id" params={{ id }} search={{ date: dateId }}>
            {title}
          </Link>
        </h1>
        {event && (
          <p className="muted" aria-live="polite">
            {formatDay(event.startTime, now, event.timeZone)}, {formatTime(event.startTime, event.timeZone)}.
            {counts && ` ${counts.attended.true} of ${event.coming} are here`}
          </p>
        )}
      </header>
      <LoadError of={loaded} />
      {attendees.length ? (
        <ul className="lined">
          {attendees.map((attendee) => {
            const { id: attendeeId, bookingId, attended } = attendee
            const name = attendee.name ?? attendee.email ?? "Someone"
            const isHere = attended === true
            return (
              <li key={attendeeId}>
                <label>
                  <Person name={name} />
                  {isHere && <span className="muted push">Here</span>}
                  <Checkbox
                    className={isHere ? undefined : "push"}
                    aria-label={`${name} is here`}
                    checked={isHere}
                    disabled={!viewer.canManage || (bookingId !== null && isPending(bookingId))}
                    onCheckedChange={(next) => void mark(attendee, next ? true : null)}
                  />
                </label>
              </li>
            )
          })}
        </ul>
      ) : (
        loaded.every(({ error }) => !error) && (
          <p className="muted">{people.state === "ready" ? "Nobody has signed up yet." : "Loading"}</p>
        )
      )}
      {viewer.canManage && (
        <footer>
          <Button variant="outline" size="lg" onClick={() => setAdding(true)}>
            <UserPlusIcon />
            Add someone
          </Button>
        </footer>
      )}
      {isAdding && <AddPersonDialog onAdd={add} writeError={joined.writeError} onClose={() => setAdding(false)} />}
    </div>
  )
}
