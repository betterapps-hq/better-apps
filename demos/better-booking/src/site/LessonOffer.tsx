import { Button } from "@buildkitgg/shadcn"
import { useMediaQuery } from "@mantine/hooks"
import { Link } from "@tanstack/react-router"
import { ChevronRightIcon, Clock3Icon, MapPinIcon, VideoIcon } from "lucide-react"
import { PlacePhoto } from "../locations/PlacePhoto"
import { formatLength } from "../times/clock"
import { Detail } from "./Detail"
import { NextFree } from "./NextFree"
import type { OfferedEventType } from "./site.functions"
import { photoOf, useSitePlaces } from "./useSitePlaces"

interface OfferProps {
  eventType: OfferedEventType
  org: string
}

/** Opens the page to pick a time on. It covers what it's in, so all of that can be pressed. */
function PickButton({ eventType: { id, metadata }, org }: OfferProps) {
  return (
    <Button
      id={`pick-${id}`}
      variant="outline"
      className="offer-link"
      nativeButton={false}
      aria-labelledby={`pick-${id} offer-${id}`}
      render={<Link to="/book/$org/$slug" params={{ org, slug: metadata.slug }} />}
    >
      <span>Pick a time</span>
      <ChevronRightIcon className="phone-only" />
    </Button>
  )
}

/** A lesson to book, with the room it's in. */
export function LessonOffer({ eventType, org }: OfferProps) {
  const { id, title, description, durationMinutes, location } = eventType
  const room = useSitePlaces().roomOf(eventType)
  // Only a phone has a place for it, so nothing else asks for the times.
  const isPhone = useMediaQuery("(max-width: 47.99rem)", false)
  const place = room?.location.name ?? location
  return (
    <li className="offer" data-room={room ? true : undefined}>
      {room && <PlacePhoto photo={photoOf(room)} kind="room" />}
      <div className="offer-body">
        <h3 id={`offer-${id}`}>{title}</h3>
        {description && <p className="muted offer-about">{description}</p>}
        <p className="offer-details">
          <Detail icon={Clock3Icon}>{formatLength(durationMinutes)}</Detail>
          {place && <Detail icon={MapPinIcon}>{place}</Detail>}
        </p>
        {isPhone && (
          <p className="offer-next">
            <NextFree eventTypeId={id} />
          </p>
        )}
      </div>
      <PickButton eventType={eventType} org={org} />
    </li>
  )
}

/** Something that isn't in a room, such as a call, on a line under the lessons that are. */
export function CallOffer({ eventType, org }: OfferProps) {
  const { id, title, description, durationMinutes, location } = eventType
  const Icon = /video|online|zoom|meet/i.test(location ?? "") ? VideoIcon : Clock3Icon
  return (
    <li className="call-offer">
      <Icon aria-hidden="true" />
      <p className="grow">
        <strong id={`offer-${id}`}>{title}</strong>
        <span className="muted">{description ?? formatLength(durationMinutes)}</span>
      </p>
      <PickButton eventType={eventType} org={org} />
    </li>
  )
}
