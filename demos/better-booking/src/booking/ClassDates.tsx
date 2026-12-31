import { Button, Card, CardAction, CardContent, CardHeader, RadioGroup } from "@buildkitgg/shadcn"
import { ChevronDownIcon } from "lucide-react"
import { LoadError } from "../components/LoadError"
import { PageSkeleton } from "../components/PageSkeleton"
import { formatDay, formatTimes } from "../lib/dates"
import type { CalendarEvent, useEvents } from "../lib/scheduling"
import { describeSeatsLeft } from "../lib/seats"
import { useNow } from "../lib/useNow"
import { whyNotBook } from "../lib/whyNotBook"
import { roomAt } from "../locations/roomNames"
import type { BookableClass } from "../site/site.functions"
import { useSitePlaces } from "../site/useSitePlaces"
import { GuestTimeZone } from "../timeZones/GuestTimeZone"
import { useGuestTimeZone } from "../timeZones/useGuestTimeZone"
import { DateChoice } from "./DateChoice"

/** What stands for all of a class's dates among the ids of single ones. */
export const everyDate = "all"

interface ClassDatesProps {
  series: Pick<BookableClass, "bookedAsWhole" | "capacity" | "seatsLeft" | "waitlist" | "resourceIds">
  dates: ReturnType<typeof useEvents>
  /** The id of the picked date, or `everyDate`. */
  picked: string | null
  onPick: (picked: string) => void
}

function aboutDate(event: CalendarEvent): string {
  const { viewer } = event
  if (viewer.canBook) {
    return describeSeatsLeft(event)
  }
  if (viewer.canJoinWaitlist) {
    return "Full, with a waitlist"
  }
  return whyNotBook(viewer.cannotBookReason) ?? ""
}

/** A class's dates: to pick one or all of them, or only to see when people sign up for the whole class. */
export function ClassDates({ series, dates, picked, onPick }: ClassDatesProps) {
  const { bookedAsWhole, capacity, seatsLeft, waitlist, resourceIds } = series
  const { roomOf } = useSitePlaces()
  const { events, state, hasMore, loadMore } = dates
  const { timeZone } = useGuestTimeZone()
  const now = useNow()
  const describe = (event: CalendarEvent) => {
    const { startTime, endTime } = event
    const room = roomOf(event)
    return (
      <>
        <strong>{formatDay(startTime, now, timeZone)}</strong>
        <span className="muted">{formatTimes(startTime, endTime, timeZone)}</span>
        {room && !resourceIds.includes(room.id) && <span className="other-room">In {roomAt(room)}</span>}
      </>
    )
  }

  let list = (
    <ul className="lined">
      {events.map((event) => (
        <li key={event.id} className="date-choice">
          <span className="date-choice-words">{describe(event)}</span>
        </li>
      ))}
    </ul>
  )
  if (!bookedAsWhole) {
    list = (
      <RadioGroup value={picked} onValueChange={(next) => onPick(String(next))} aria-label="Dates">
        <ul className="lined">
          {(hasMore || events.length > 1) && (
            <DateChoice
              value={everyDate}
              about={waitlist ? "With the waitlist where it’s full" : "Where there’s a seat"}
            >
              <strong>Every date</strong>
            </DateChoice>
          )}
          {events.map((event) => (
            <DateChoice
              key={event.id}
              value={event.id}
              about={aboutDate(event)}
              isDisabled={!event.viewer.canBook && !event.viewer.canJoinWaitlist}
            >
              {describe(event)}
            </DateChoice>
          ))}
        </ul>
      </RadioGroup>
    )
  }

  return (
    <Card>
      <CardHeader>
        <h2>{bookedAsWhole ? "Every date" : "Pick a date"}</h2>
        {bookedAsWhole && seatsLeft !== null && (
          <CardAction className="muted">{seatsLeft ? describeSeatsLeft({ capacity, seatsLeft }) : "Full"}</CardAction>
        )}
      </CardHeader>
      <CardContent className="stack gap-3">
        <GuestTimeZone />
        <LoadError of={dates} />
        {state === "loading" ? <PageSkeleton /> : list}
        {hasMore && (
          <div>
            <Button variant="ghost" size="sm" onClick={() => void loadMore()}>
              Show more dates
              <ChevronDownIcon />
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
