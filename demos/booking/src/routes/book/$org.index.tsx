import { Button } from "@buildkitgg/shadcn"
import { orderBy, partition, uniqBy } from "@buildkitgg/typescript-utils"
import { createFileRoute, Link } from "@tanstack/react-router"
import { z } from "zod"
import { hostNames } from "../../lib/hosts"
import { useNow } from "../../lib/useNow"
import { firstName, joinNames } from "../../lib/words"
import { ClassOffer } from "../../site/ClassOffer"
import { CallOffer, LessonOffer } from "../../site/LessonOffer"
import { LocationPhotos } from "../../site/LocationPhotos"
import { getOffers } from "../../site/site.functions"
import { SiteTitle } from "../../site/SiteTitle"
import { useSitePlaces } from "../../site/useSitePlaces"

export const Route = createFileRoute("/book/$org/")({
  validateSearch: z.object({
    /** The building to show only what's at. */
    location: z.string().max(200).optional().catch(undefined)
  }),
  loader: ({ params: { org } }) => getOffers({ data: { org } }),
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
  const { name, eventTypes, classes, addresses, nextDates } = Route.useLoaderData()
  const { org } = Route.useParams()
  const { location: pickedId } = Route.useSearch()
  const { locations: all, roomOf } = useSitePlaces()
  const now = useNow()
  const offers = [...eventTypes, ...classes]
  const hosts = orderBy(
    uniqBy(
      offers.flatMap((offer) => offer.hosts),
      ({ userId }) => userId
    ),
    ["name"],
    ["asc"]
  )
  const locations = all.filter(({ id }) => offers.some((offer) => roomOf(offer)?.location.id === id))
  const picked = locations.length > 1 ? locations.find(({ id }) => id === pickedId) : undefined
  const isThere = (offer: (typeof offers)[number]) => !picked || roomOf(offer)?.location === picked
  const lessons = eventTypes.filter((eventType) => isThere(eventType) && (!locations.length || roomOf(eventType)))
  const calls = eventTypes.filter((eventType) => !picked && !lessons.includes(eventType))
  // The ones to sign up for come first.
  const shownClasses = partition(classes.filter(isThere), ({ viewer }) => viewer.canBook).flat()
  const people =
    hosts.length > 1 ? joinNames(hosts.map((host) => firstName(host.name ?? "someone who left"))) : hostNames(hosts)
  const places = locations.length ? `, at ${joinNames(locations.map((location) => location.name))}` : ` at ${name}`
  // The heading over what's at one building says enough.
  const headingClass = picked ? "visually-hidden" : undefined

  return (
    <div className="site-home" data-picked={picked ? true : undefined}>
      <SiteTitle
        title={titleFor(eventTypes.length > 0, classes.length > 0)}
        about={hosts.length ? `With ${people}${places}` : `${name} has nothing to book right now.`}
      />
      {locations.length > 0 && <LocationPhotos locations={locations} addresses={addresses} picked={picked} now={now} />}
      {picked && (
        <div className="row site-picked">
          <h2 className="grow" aria-live="polite">
            At {picked.name}
          </h2>
          <Button
            variant="ghost"
            size="sm"
            nativeButton={false}
            render={
              <Link to="." search={(previous) => ({ ...previous, location: undefined })} replace resetScroll={false} />
            }
          >
            {locations.length === 2 ? "Show both" : "Show all"}
          </Button>
        </div>
      )}
      {(lessons.length > 0 || calls.length > 0) && (
        <section className="site-offers" aria-labelledby="one-on-one">
          <h2 id="one-on-one" className={headingClass}>
            One-on-one
          </h2>
          {lessons.length > 0 && (
            <ul className="offers">
              {lessons.map((eventType) => (
                <LessonOffer key={eventType.id} eventType={eventType} org={org} />
              ))}
            </ul>
          )}
          {calls.length > 0 && (
            <ul className="stack gap-3">
              {calls.map((eventType) => (
                <CallOffer key={eventType.id} eventType={eventType} org={org} />
              ))}
            </ul>
          )}
        </section>
      )}
      {shownClasses.length > 0 && (
        <section className="site-offers" aria-labelledby="classes">
          <h2 id="classes" className={headingClass}>
            Classes
          </h2>
          <ul className="class-offers">
            {shownClasses.map((series) => (
              <ClassOffer key={series.id} series={series} next={nextDates[series.id]} org={org} now={now} />
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
