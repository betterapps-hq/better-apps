import { Button, Checkbox } from "@buildkitgg/shadcn"
import { createFileRoute, Link, notFound } from "@tanstack/react-router"
import { UserPlusIcon } from "lucide-react"
import { useState } from "react"
import { AddPersonDialog } from "../../classes/AddPersonDialog"
import { Person } from "../../components/Person"
import { dateOf, formatDay, formatTime } from "../../lib/dates"
import { useAction } from "../../lib/useAction"
import { getClass, setAttendance } from "../../scheduling/host.functions"

export const Route = createFileRoute("/_host/classes/$id/check-in/$date")({
  loader: async ({ params: { id, date } }) => {
    const series = await getClass({ data: { id } })
    const found = series.dates.find(({ start }) => dateOf(start) === date)
    if (!found) {
      throw notFound()
    }
    return { series, date: found }
  },
  head: ({ loaderData }) => ({ meta: [{ title: `Check in, ${loaderData?.series.title} | Better Booking` }] }),
  component: CheckInPage
})

function CheckInPage() {
  const { series, date } = Route.useLoaderData()
  const [isAdding, setAdding] = useState(false)
  const { run } = useAction()
  const { id: classId, title, now, canEdit } = series
  const here = date.people.filter(({ attended }) => attended).length

  return (
    <div className="check-in">
      <header>
        <h1>
          <Link to="/classes/$id" params={{ id: classId }} search={{ date: dateOf(date.start) }}>
            {title}
          </Link>
        </h1>
        <p className="muted" aria-live="polite">
          {formatDay(date.start, now)}, {formatTime(date.start)}. {here} of {date.people.length} are here
        </p>
      </header>
      {date.people.length ? (
        <ul className="lined">
          {date.people.map(({ bookingId, name, attended }) => (
            <li key={bookingId}>
              <label>
                <Person name={name} />
                {attended && <span className="muted push">Here</span>}
                <Checkbox
                  className={attended ? undefined : "push"}
                  aria-label={`${name} is here`}
                  checked={attended === true}
                  disabled={!canEdit}
                  onCheckedChange={(isHere) =>
                    void run(() =>
                      setAttendance({ data: { bookingId, dateId: date.id, attended: isHere ? true : null } })
                    )
                  }
                />
              </label>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">Nobody has signed up yet.</p>
      )}
      {canEdit && (
        <footer>
          <Button variant="outline" size="lg" onClick={() => setAdding(true)}>
            <UserPlusIcon />
            Add someone
          </Button>
        </footer>
      )}
      {isAdding && <AddPersonDialog classId={classId} dateId={date.id} onClose={() => setAdding(false)} />}
    </div>
  )
}
