import { Button, Card, CardContent, CardDescription, CardFooter, CardHeader } from "@buildkitgg/shadcn"
import { createFileRoute, Link } from "@tanstack/react-router"
import { uniqBy } from "es-toolkit"
import { Clock3Icon, MapPinIcon } from "lucide-react"
import { hostNames } from "../../lib/hosts"
import { ClassOffer } from "../../site/ClassOffer"
import { Detail } from "../../site/Detail"
import { getOffers } from "../../site/site.functions"
import { SiteTitle } from "../../site/SiteTitle"

export const Route = createFileRoute("/book/$org/")({
  loader: ({ params: { org } }) => getOffers({ data: { org } }),
  head: ({ loaderData }) => ({ meta: [{ title: `Book with ${loaderData?.name ?? "us"}` }] }),
  component: StudioPage
})

function titleFor(hasEventTypes: boolean, hasClasses: boolean): string {
  if (hasEventTypes && hasClasses) {
    return "Book a time or join a class"
  }
  return hasClasses ? "Join a class" : "Pick what to book"
}

function StudioPage() {
  const { name, eventTypes, classes } = Route.useLoaderData()
  const { org } = Route.useParams()
  const hosts = uniqBy(
    [...eventTypes, ...classes].flatMap((offer) => offer.hosts),
    ({ userId }) => userId
  )
  return (
    <>
      <SiteTitle
        title={titleFor(eventTypes.length > 0, classes.length > 0)}
        about={hosts.length ? `With ${hostNames(hosts)} at ${name}` : `${name} has nothing to book right now.`}
      />
      {eventTypes.length > 0 && (
        <section className="stack gap-3" aria-labelledby="one-on-one">
          <h2 id="one-on-one">One-on-one</h2>
          <ul className="offers">
            {eventTypes.map(({ id, title, description, durationMinutes, location, metadata: { slug } }) => (
              <li key={id}>
                <Card>
                  <CardHeader>
                    <h3 id={`offer-${id}`}>{title}</h3>
                    <CardDescription>{description}</CardDescription>
                  </CardHeader>
                  <CardContent className="offer-details">
                    <Detail icon={Clock3Icon}>{`${durationMinutes} min`}</Detail>
                    {location && <Detail icon={MapPinIcon}>{location}</Detail>}
                  </CardContent>
                  <CardFooter>
                    <Button
                      id={`pick-${id}`}
                      variant="outline"
                      nativeButton={false}
                      aria-labelledby={`pick-${id} offer-${id}`}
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
            {classes.map((series) => (
              <ClassOffer key={series.id} series={series} org={org} />
            ))}
          </ul>
        </section>
      )}
    </>
  )
}
