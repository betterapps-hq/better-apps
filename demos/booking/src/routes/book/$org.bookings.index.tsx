import { Button } from "@buildkitgg/shadcn"
import { createFileRoute, getRouteApi, Link } from "@tanstack/react-router"
import { ChevronRightIcon } from "lucide-react"
import { LoadError } from "../../components/LoadError"
import { PageSkeleton } from "../../components/PageSkeleton"
import { formatLongDate, formatTimes } from "../../lib/dates"
import { useBookings, type BookingEvent } from "../../lib/scheduling"
import { useNow } from "../../lib/useNow"
import { count } from "../../lib/words"
import { isAhead } from "../../myBookings/myStatus"
import { authClient } from "../../session/authClient"
import { pageTitle } from "../../site/pageTitle"
import { SiteTitle } from "../../site/SiteTitle"
import { useGuestTimeZone } from "../../timeZones/useGuestTimeZone"

export const Route = createFileRoute("/book/$org/bookings/")({
  head: ({ matches }) => ({ meta: [pageTitle("Your bookings", matches)] }),
  component: MyBookingsPage
})

const site = getRouteApi("/book/$org")

function MyBookingsPage() {
  const { id: orgId } = site.useLoaderData()
  const { org } = Route.useParams()
  const { timeZone } = useGuestTimeZone()
  const now = useNow()
  const session = authClient.useSession()
  // What's over is in it too, so a guest can find what they had. Without a session, this browser hasn't booked anything.
  const list = useBookings(
    session.data ? { orgId, mine: true, from: new Date(0).toISOString(), direction: "desc" } : null
  )
  const { bookings, state, error, hasMore } = list

  function describe(events: readonly BookingEvent[]): string {
    const [next, ...later] = events.filter((event) => isAhead(event, now))
    if (!next) {
      return "Nothing coming up"
    }
    const more = later.length ? `, and ${count(later.length, "more date")}` : ""
    return `${formatLongDate(next.startTime, timeZone)}, ${formatTimes(next.startTime, next.endTime, timeZone)}${more}`
  }

  const isLoading = session.isPending || (session.data !== null && state === "loading")
  if (isLoading) {
    return (
      <div className="my-bookings">
        <SiteTitle title="Your bookings" about="What you’ve booked in this browser" />
        <PageSkeleton />
      </div>
    )
  }
  if (error && !bookings.length) {
    return (
      <div className="my-bookings">
        <SiteTitle title="Your bookings" about="What you’ve booked in this browser" />
        <LoadError error={error} onRetry={list.refresh} />
      </div>
    )
  }
  const isEmpty = !bookings.length
  return (
    <div className="my-bookings">
      <SiteTitle
        title="Your bookings"
        about={
          isEmpty
            ? "Nothing booked in this browser yet. To see a booking here, open the link in its email."
            : "What you’ve booked in this browser"
        }
      />
      {bookings.length > 0 ? (
        <ul className="class-list lined">
          {bookings.map(({ booking: { id }, events }) => (
            <li key={id}>
              <div className="stack grow">
                <h2>
                  <Link to="/book/$org/bookings/$id" params={{ org, id }} className="row-link">
                    {events[0]?.title}
                  </Link>
                </h2>
                <p className="muted">{describe(events)}</p>
              </div>
              <ChevronRightIcon aria-hidden="true" />
            </li>
          ))}
        </ul>
      ) : (
        <div>
          <Button nativeButton={false} render={<Link to="/book/$org" params={{ org }} />}>
            See what to book
          </Button>
        </div>
      )}
      {hasMore && (
        <div>
          <Button variant="outline" onClick={() => void list.loadMore()}>
            Show more
          </Button>
        </div>
      )}
      {error && bookings.length > 0 && <LoadError error={error} onRetry={list.refresh} />}
    </div>
  )
}
