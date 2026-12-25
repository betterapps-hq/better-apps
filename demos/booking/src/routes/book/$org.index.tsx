import { Button, Card, CardContent, CardDescription, CardFooter, CardHeader } from "@buildkitgg/shadcn"
import { createFileRoute, Link } from "@tanstack/react-router"
import { Clock3Icon } from "lucide-react"
import { formatTimes, joinNames } from "../../lib/dates"
import { describeWeekdays, placeName } from "../../lib/words"
import { getStudio } from "../../scheduling/guest.functions"
import { Detail, placeIcon } from "../../site/Detail"
import { SiteTitle } from "../../site/SiteTitle"

export const Route = createFileRoute("/book/$org/")({
  loader: ({ params: { org } }) => getStudio({ data: { org } }),
  head: ({ loaderData }) => ({ meta: [{ title: `Book with ${loaderData?.name ?? "us"}` }] }),
  component: StudioPage
})

function titleFor(hasEventTypes: boolean, hasClasses: boolean): string {
  if (hasEventTypes && hasClasses) {
    return "Book a lesson or join a class"
  }
  return hasClasses ? "Join a class" : "Pick what to book"
}

function StudioPage() {
  const { name, hosts, eventTypes, classes } = Route.useLoaderData()
  const { org } = Route.useParams()
  return (
    <>
      <SiteTitle
        title={titleFor(eventTypes.length > 0, classes.length > 0)}
        about={hosts.length ? `With ${joinNames(hosts)} at ${name}` : `${name} has nothing to book right now.`}
      />
      {eventTypes.length > 0 && (
        <section className="stack gap-3" aria-labelledby="one-on-one">
          <h2 id="one-on-one">One-on-one</h2>
          <ul className="offers">
            {eventTypes.map(({ slug, title, description, durationMinutes, location }) => (
              <li key={slug}>
                <Card>
                  <CardHeader>
                    <h3 id={`offer-${slug}`}>{title}</h3>
                    <CardDescription>{description}</CardDescription>
                  </CardHeader>
                  <CardContent className="offer-details">
                    <Detail icon={Clock3Icon}>{`${durationMinutes} min`}</Detail>
                    <Detail icon={placeIcon(location)}>{placeName(location).replace(/ call$/i, "")}</Detail>
                  </CardContent>
                  <CardFooter>
                    <Button
                      id={`pick-${slug}`}
                      variant="outline"
                      nativeButton={false}
                      aria-labelledby={`pick-${slug} offer-${slug}`}
                      render={<Link to="/book/$org/$slug" params={{ org, slug }} />}
                    >
                      Pick a time
                    </Button>
                  </CardFooter>
                </Card>
              </li>
            ))}
          </ul>
        </section>
      )}
      {classes.length > 0 && (
        <section className="stack gap-3" aria-labelledby="classes">
          <h2 id="classes">Classes</h2>
          <ul className="class-list lined">
            {classes.map(({ slug, title, dates, bookedAsWhole, hasWaitlist, seats }) => (
              <li key={slug}>
                <div className="stack grow">
                  <h3 id={`class-${slug}`}>{title}</h3>
                  <p className="muted">
                    {describeWeekdays(dates.map(({ start }) => start))}, {formatTimes(dates[0]!.start, dates[0]!.end)},{" "}
                    {bookedAsWhole ? "whole course" : "any date"}
                  </p>
                </div>
                <span className="muted">{seats}</span>
                <Button
                  id={`join-${slug}`}
                  variant="outline"
                  size="sm"
                  nativeButton={false}
                  aria-labelledby={`join-${slug} class-${slug}`}
                  render={<Link to="/book/$org/$slug" params={{ org, slug }} />}
                >
                  {seats === "Full" && hasWaitlist ? "Join waitlist" : "Sign up"}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  )
}
