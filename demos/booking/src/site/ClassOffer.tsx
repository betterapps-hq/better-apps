import { Button } from "@buildkitgg/shadcn"
import { Link } from "@tanstack/react-router"
import { addMinutes, isEqual } from "date-fns"
import { ChevronRightIcon, MapPinIcon } from "lucide-react"
import { formatSpan, formatTimes } from "../lib/dates"
import { repeatDays } from "../lib/repeatDays"
import { describeSeatsLeft } from "../lib/seats"
import { whyNotBook } from "../lib/whyNotBook"
import { PlacePhoto } from "../locations/PlacePhoto"
import { timeZoneCity } from "../timeZones/TimeZoneField"
import { useGuestTimeZone } from "../timeZones/useGuestTimeZone"
import { Detail } from "./Detail"
import { describeNextSeats, type NextDate } from "./nextSeats"
import type { OfferedClass } from "./site.functions"
import { photoOf, useSitePlaces } from "./useSitePlaces"

interface ClassOfferProps {
  series: OfferedClass
  /** Its next date, when people sign up by the date. */
  next: NextDate | undefined
  org: string
  now: Date
}

/** A class to sign up for, with when and where it is, and what's left. */
export function ClassOffer({ series, next, org, now }: ClassOfferProps) {
  const { id, title, location, bookedAsWhole, capacity, seatsLeft, metadata, viewer } = series
  const { timeZone: ownZone } = useGuestTimeZone()
  const { firstStartTime, lastStartTime, startTime, durationMinutes, timeZone } = series
  const room = useSitePlaces().roomOf(series)
  const place = room?.location.name ?? location
  const zone = timeZone === ownZone ? "" : ` in ${timeZoneCity(timeZone)}`
  const times = `${formatTimes(startTime, addMinutes(startTime, durationMinutes), timeZone)}${zone}`
  const span = formatSpan(firstStartTime, lastStartTime, timeZone)
  const isOnce = isEqual(firstStartTime, lastStartTime)
  const days = (length: "long" | "short") => (isOnce ? null : repeatDays(series, length)) ?? span
  const whenClosed = viewer.canJoinWaitlist ? "Join waitlist" : "See dates"
  const left = next ? describeNextSeats(next, now, timeZone) : null
  const seats = seatsLeft === null ? left : describeSeatsLeft({ capacity, seatsLeft })
  return (
    <li className="offer class-offer" data-room={room ? true : undefined}>
      {room && <PlacePhoto photo={photoOf(room)} kind="room" />}
      <div className="offer-body">
        <h3 id={`class-${id}`}>{title}</h3>
        <p className="muted">
          <span className="desktop-only">{days("long")}</span>
          <span className="phone-only">{days("short")}</span>, {times}
          {bookedAsWhole ? ", whole course" : <span className="desktop-only">, any date</span>}
        </p>
      </div>
      {place && <Detail icon={MapPinIcon}>{place}</Detail>}
      <p className="offer-next" data-closed={!viewer.canBook || undefined}>
        {whyNotBook(viewer.cannotBookReason) ?? seats}
      </p>
      <Button
        id={`join-${id}`}
        variant="outline"
        size="sm"
        className="offer-link"
        nativeButton={false}
        aria-labelledby={`join-${id} class-${id}`}
        render={<Link to="/book/$org/$slug" params={{ org, slug: metadata?.slug ?? "" }} />}
      >
        <span>{viewer.canBook ? "Sign up" : whenClosed}</span>
        <ChevronRightIcon className="phone-only" />
      </Button>
    </li>
  )
}
