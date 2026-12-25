import { Button } from "@buildkitgg/shadcn"
import { createFileRoute, Link } from "@tanstack/react-router"
import { ChevronRightIcon } from "lucide-react"
import { formatLongDate, formatTimes } from "../../lib/dates"
import { count } from "../../lib/words"
import { listMyBookings } from "../../scheduling/guest.functions"
import { pageTitle } from "../../site/pageTitle"
import { SiteTitle } from "../../site/SiteTitle"

export const Route = createFileRoute("/book/$org/bookings/")({
  loader: ({ params: { org } }) => listMyBookings({ data: { org } }),
  head: ({ matches }) => ({ meta: [pageTitle("Your bookings", matches)] }),
  component: MyBookingsPage
})

function MyBookingsPage() {
  const bookings = Route.useLoaderData()
  const { org } = Route.useParams()
  return (
    <div className="my-bookings">
      <SiteTitle
        title="Your bookings"
        about={
          bookings.length
            ? "What you’ve booked in this browser"
            : "Nothing booked in this browser yet. To see a booking here, open the link in its email."
        }
      />
      {bookings.length ? (
        <ul className="class-list lined">
          {bookings.map(({ id, title, next, later }) => (
            <li key={id}>
              <div className="stack grow">
                <h2>
                  <Link to="/book/$org/bookings/$id" params={{ org, id }} className="row-link">
                    {title}
                  </Link>
                </h2>
                <p className="muted">
                  {next
                    ? `${formatLongDate(next.start)}, ${formatTimes(next.start, next.end)}${later ? `, and ${count(later, "more date")}` : ""}`
                    : "Nothing coming up"}
                </p>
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
    </div>
  )
}
