import { Button, Card, CardAction, CardContent, CardHeader, RadioGroup } from "@buildkitgg/shadcn"
import { ChevronDownIcon } from "lucide-react"
import { LoadError } from "../components/LoadError"
import { PageSkeleton } from "../components/PageSkeleton"
import { formatDay, formatTimes } from "../lib/dates"
import type { CalendarEvent, useEvents } from "../lib/scheduling"
import { useNow } from "../lib/useNow"
import { count } from "../lib/words"
import type { BookableClass } from "../site/site.functions"
import { GuestTimeZone } from "../timeZones/GuestTimeZone"
import { useGuestTimeZone } from "../timeZones/useGuestTimeZone"
import { DateChoice } from "./DateChoice"

/** What stands for all of a class's dates among the ids of single ones. */
export const everyDate = "all"

interface ClassDatesProps {
  series: Pick<BookableClass, "bookedAsWhole" | "seatsLeft" | "waitlist">
  dates: ReturnType<typeof useEvents>
  /** The id of the picked date, or `everyDate`. */
  picked: string | null
  onPick: (picked: string) => void
}

function aboutDate({ seatsLeft, viewer }: CalendarEvent): string {
  if (viewer.bookingId) {
    return "You’ve signed up"
  }
  if (viewer.canBook) {
    return `${count(seatsLeft, "seat")} left`
  }
  if (viewer.canJoinWaitlist) {
    return "Full, with a waitlist"
  }
  return seatsLeft === 0 ? "Full" : "Sign-up isn’t open"
}

/** A class's dates: to pick one or all of them, or only to see when people sign up for the whole class. */
export function ClassDates({ series, dates, picked, onPick }: ClassDatesProps) {
  const { bookedAsWhole, seatsLeft, waitlist } = series
  const { events, state, error, hasMore, loadMore, refresh } = dates
  const { timeZone } = useGuestTimeZone()
  const now = useNow()
  const describe = ({ startTime, endTime }: CalendarEvent) => (
    <>
      <strong>{formatDay(startTime, now, timeZone)}</strong>
      <span className="muted">{formatTimes(startTime, endTime, timeZone)}</span>
    </>
  )

  let list = (
    <ul className="lined">
      {events.map((event) => (
        <li key={event.id} className="date-choice">
          {describe(event)}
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
          <CardAction className="muted">{seatsLeft ? `${count(seatsLeft, "seat")} left` : "Full"}</CardAction>
        )}
      </CardHeader>
      <CardContent className="stack gap-3">
        <GuestTimeZone />
        {state === "error" && <LoadError error={error} onRetry={refresh} />}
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
