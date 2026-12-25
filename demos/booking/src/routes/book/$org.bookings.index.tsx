import { Button } from "@buildkitgg/shadcn"
import { createFileRoute, getRouteApi, Link } from "@tanstack/react-router"
import { ChevronRightIcon } from "lucide-react"
import { useId, useState } from "react"
import { LoadError } from "../../components/LoadError"
import { PageSkeleton } from "../../components/PageSkeleton"
import { StatusBadge } from "../../components/StatusBadge"
import { formatLongDate, formatTimes } from "../../lib/dates"
import { useBookings } from "../../lib/scheduling"
import { useNow } from "../../lib/useNow"
import { myStatus } from "../../myBookings/myStatus"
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
  const session = authClient.useSession()
  // When the page opened, so the lists aren't asked for again each moment.
  const [openedAt] = useState(() => new Date().toISOString())
  // Without a session, this browser hasn't booked anything.
  const mine = session.data ? { orgId, mine: true } : null
  const ahead = useBookings(mine)
  const over = useBookings(mine && { ...mine, to: openedAt, direction: "desc" })
  const isLoading = session.isPending || (mine !== null && [ahead, over].some(({ state }) => state === "loading"))
  const error = ahead.error ?? over.error
  const isEmpty = !ahead.bookings.length && !over.bookings.length
  if (isLoading || (error && isEmpty)) {
    return (
      <div className="my-bookings">
        <SiteTitle title="Your bookings" about="What you’ve booked in this browser" />
        {error ? (
          <LoadError error={error} onRetry={async () => Promise.all([ahead.refresh(), over.refresh()])} />
        ) : (
          <PageSkeleton />
        )}
      </div>
    )
  }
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
      {isEmpty ? (
        <div>
          <Button nativeButton={false} render={<Link to="/book/$org" params={{ org }} />}>
            See what to book
          </Button>
        </div>
      ) : (
        <>
          <MyBookings title="Coming up" list={ahead} org={org} empty="Nothing coming up." />
          {over.bookings.length > 0 && <MyBookings title="Over" list={over} org={org} empty="" />}
        </>
      )}
    </div>
  )
}

interface MyBookingsProps {
  title: string
  list: ReturnType<typeof useBookings>
  org: string
  empty: string
}

function MyBookings({ title, list, org, empty }: MyBookingsProps) {
  const { bookings, error, hasMore, loadMore, refresh } = list
  const { timeZone } = useGuestTimeZone()
  const now = useNow()
  const id = useId()
  return (
    <section className="stack gap-3" aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
      {bookings.length ? (
        <ul className="class-list lined">
          {bookings.map(({ booking, events: [event, ...others] }) => {
            // A list has the date it found first, and then up to nine others.
            if (!event) {
              return null
            }
            const { label, tone } = myStatus(event, now)
            return (
              <li key={booking.id}>
                <div className="stack grow">
                  <h3>
                    <Link to="/book/$org/bookings/$id" params={{ org, id: booking.id }} className="row-link">
                      {event.title}
                    </Link>
                  </h3>
                  <p className="muted">
                    {formatLongDate(event.startTime, timeZone)}, {formatTimes(event.startTime, event.endTime, timeZone)}
                    {others.length > 0 && ", and other dates"}
                  </p>
                </div>
                <StatusBadge tone={tone}>{label}</StatusBadge>
                <ChevronRightIcon aria-hidden="true" />
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="muted">{empty}</p>
      )}
      {hasMore && (
        <div>
          <Button variant="outline" onClick={() => void loadMore()}>
            Show more
          </Button>
        </div>
      )}
      {error && <LoadError error={error} onRetry={refresh} />}
    </section>
  )
}
