import { Button, Field, FieldLabel } from "@buildkitgg/shadcn"
import { getRouteApi } from "@tanstack/react-router"
import { Clock3Icon, MapPinIcon, RepeatIcon } from "lucide-react"
import { useId } from "react"
import { Choice } from "../components/Choice"
import { LoadError } from "../components/LoadError"
import { PersonAvatar } from "../components/PersonAvatar"
import { formatLongDate, formatTime } from "../lib/dates"
import { describeHosts } from "../lib/hosts"
import { count } from "../lib/words"
import { Detail } from "../site/Detail"
import type { BookableEventType } from "../site/site.functions"
import { useSitePlaces } from "../site/useSitePlaces"
import { formatLength } from "../times/clock"
import { MonthCalendar } from "../times/MonthCalendar"
import { repeatChoices } from "../times/repeatChoices"
import { TimeList } from "../times/TimeList"
import type { Times } from "../times/useTimes"
import { GuestTimeZone } from "../timeZones/GuestTimeZone"

interface PickTimeProps {
  eventType: BookableEventType
  /** Its room's, when everyone can know. */
  address: string | null
  times: Times
  occurrences: number
  maxOccurrences: number
}

const route = getRouteApi("/book/$org/$slug")

/** A month and a day's free times, and what's being booked beside them. */
export function PickTime({ eventType, address, times, occurrences, maxOccurrences }: PickTimeProps) {
  const { title, description, durationMinutes, location, hosts, availabilityMethod } = eventType
  const { state, isRefreshing, timeZone, month, showMonth, freeDates, day, startTime } = times
  const navigate = route.useNavigate()
  const id = useId()
  const isLoading = state === "loading" || isRefreshing
  const dayName = day?.slots[0] && formatLongDate(day.slots[0].startTime, timeZone)
  const whyNoTimes = isLoading ? "Loading times" : "No free times this month."
  const people = describeHosts(hosts, availabilityMethod)
  const room = useSitePlaces().roomOf(eventType)
  const place = room ? `${room.name}, ${room.location.name}` : location
  const length = formatLength(durationMinutes)

  // The picked time is in the page's address, so it's still there after a reload.
  const pick = (next: { time?: string | undefined; weeks?: number | undefined }) =>
    void navigate({ search: (previous) => ({ ...previous, ...next }), replace: true, resetScroll: false })

  return (
    <div className="picker" aria-busy={isLoading}>
      <div className="picker-panes">
        <div className="picker-about">
          <span className="avatars desktop-only">
            {hosts.map(({ userId, name }) => (
              <PersonAvatar key={userId} name={name ?? "?"} size={40} />
            ))}
          </span>
          <div className="stack gap-1">
            <p className="muted desktop-only">{people}</p>
            <h1>{title}</h1>
            <p className="muted phone-only">
              {length} with {people}
            </p>
            {place && <p className="muted phone-only">{[place, address].filter(Boolean).join(". ")}</p>}
            {description && <p className="muted">{description}</p>}
          </div>
          <div className="picker-details desktop-only">
            <Detail icon={Clock3Icon}>{length}</Detail>
            {place && <Detail icon={MapPinIcon}>{place}</Detail>}
            {address && <p className="muted picker-address">{address}</p>}
          </div>
          {maxOccurrences > 1 && (
            <Field className="picker-repeat">
              <FieldLabel htmlFor={id}>How often</FieldLabel>
              <Choice
                id={id}
                icon={<RepeatIcon />}
                items={repeatChoices(maxOccurrences)}
                value={String(occurrences)}
                onChange={(weeks) => pick({ weeks: weeks === "1" ? undefined : Number(weeks) })}
              />
            </Field>
          )}
          <GuestTimeZone />
        </div>
        <div className="picker-date">
          <MonthCalendar
            month={month}
            onMonthChange={(next) => {
              showMonth(next)
              pick({ time: undefined })
            }}
            free={freeDates}
            selected={day?.date ?? null}
            onSelect={(date) => {
              times.pickDay(date)
              pick({ time: undefined })
            }}
          />
        </div>
        <div className="picker-times">
          {day && dayName ? (
            <>
              <div>
                <h2>{dayName}</h2>
                <p className="muted desktop-only">{count(day.slots.length, "free time")}</p>
              </div>
              <TimeList
                label={`Free times, ${dayName}`}
                slots={day.slots}
                timeZone={timeZone}
                selected={startTime}
                onSelect={(time) => {
                  times.pickTime(time)
                  pick({ time })
                }}
              />
            </>
          ) : (
            (state === "error" && <LoadError of={times} />) || <output className="muted">{whyNoTimes}</output>
          )}
        </div>
      </div>
      <footer className="picker-footer">
        <div className="grow desktop-only" aria-live="polite">
          {startTime ? (
            <>
              <strong>
                {formatLongDate(startTime, timeZone)} at {formatTime(startTime, timeZone)}
              </strong>
              <p className="muted">{occurrences > 1 ? `The same time each week, ${occurrences} times` : length}</p>
            </>
          ) : (
            <p className="muted">Pick a time to go on.</p>
          )}
        </div>
        <Button
          disabled={!startTime}
          onClick={() => void navigate({ search: (previous) => ({ ...previous, details: true }) })}
        >
          Continue
        </Button>
      </footer>
    </div>
  )
}
