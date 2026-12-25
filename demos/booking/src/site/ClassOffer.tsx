import { Button } from "@buildkitgg/shadcn"
import { Link } from "@tanstack/react-router"
import { addMinutes } from "date-fns"
import { formatSpan, formatTimes } from "../lib/dates"
import { count } from "../lib/words"
import { timeZoneName } from "../timeZones/TimeZoneField"
import { useGuestTimeZone } from "../timeZones/useGuestTimeZone"
import type { OfferedClass } from "./site.functions"

/** A class to sign up for, with when it is and what's left. */
export function ClassOffer({ series, org }: { series: OfferedClass; org: string }) {
  const { id, title, bookedAsWhole, seatsLeft, data, viewer } = series
  const { timeZone: ownZone } = useGuestTimeZone()
  const { firstStartTime, lastStartTime, startTime, durationMinutes, timeZone } = series
  const zone = timeZone === ownZone ? "" : ` in ${timeZoneName(timeZone)}`
  const whenClosed = viewer.canJoinWaitlist ? "Join waitlist" : "See dates"
  return (
    <li>
      <div className="stack grow">
        <h3 id={`class-${id}`}>{title}</h3>
        <p className="muted">
          {formatSpan(firstStartTime, lastStartTime, timeZone)},{" "}
          {formatTimes(startTime, addMinutes(startTime, durationMinutes), timeZone)}
          {zone}, {bookedAsWhole ? "whole course" : "any date"}
        </p>
      </div>
      {seatsLeft !== null && <span className="muted">{seatsLeft ? `${count(seatsLeft, "seat")} left` : "Full"}</span>}
      <Button
        id={`join-${id}`}
        variant="outline"
        size="sm"
        nativeButton={false}
        aria-labelledby={`join-${id} class-${id}`}
        render={<Link to="/book/$org/$slug" params={{ org, slug: data?.slug ?? "" }} />}
      >
        {viewer.canBook ? "Sign up" : whenClosed}
      </Button>
    </li>
  )
}
