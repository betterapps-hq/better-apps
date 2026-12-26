import { Button } from "@buildkitgg/shadcn"
import { LoadError } from "../components/LoadError"
import { Person } from "../components/Person"
import { useAttendees } from "../lib/scheduling"

/** Who's coming to a date, with what they answered or their address. */
export function ComingList({ eventId }: { eventId: string }) {
  const { attendees, state, error, hasMore, loadMore, refresh } = useAttendees({ eventId }, { limit: 100 })
  if (state === "error") {
    return <LoadError error={error} onRetry={refresh} />
  }
  if (!attendees.length) {
    return <p className="muted">{state === "ready" ? "Nobody yet." : "Loading"}</p>
  }
  return (
    <div className="stack gap-3">
      <ul className="stack gap-1">
        {attendees.map(({ id, name, email, additionalFields, attended }) => (
          <li key={id} className="class-seat">
            <Person name={name ?? email ?? "Someone"} about={additionalFields?.answer ?? email} />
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
