import { Button, Field, FieldLabel } from "@buildkitgg/shadcn"
import { getRouteApi } from "@tanstack/react-router"
import { Clock3Icon, GlobeIcon, RepeatIcon } from "lucide-react"
import { useId, useState } from "react"
import { Choice } from "../components/Choice"
import { PersonAvatar } from "../components/PersonAvatar"
import { dateOf, formatDates, formatLongDate, formatTime, weekdayName } from "../lib/dates"
import { useLoaded } from "../lib/useLoaded"
import { atPlace, count, firstName } from "../lib/words"
import { getTimes, type BookableEventType } from "../scheduling/guest.functions"
import { Detail, placeIcon } from "../site/Detail"
import { firstOf, lastOf, monthOf, weeklyFrom } from "../times/calendarDates"
import { MonthCalendar } from "../times/MonthCalendar"
import { repeatChoices } from "../times/repeatChoices"
import { TimeList } from "../times/TimeList"
import { describeHosts } from "./describeHosts"

interface PickTimeProps {
  item: BookableEventType
  time: string | null
  occurrences: number
}

const route = getRouteApi("/book/$org/$slug")

/** A month and a day's free times, and what's being booked beside them. */
export function PickTime({ item, time, occurrences }: PickTimeProps) {
  const { now, hosts, hosting, title, description, durationMinutes, location, maxOccurrences, lastDate } = item
  const { org, slug } = route.useParams()
  const navigate = route.useNavigate()
  const id = useId()
  const today = dateOf(now)
  const [month, setMonth] = useState(monthOf(time ?? now))
  const [chosenDate, setChosenDate] = useState(time && dateOf(time))
  const { value, hasFailed, isLoading } = useLoaded(`${slug} ${month} ${occurrences}`, () =>
    getTimes({ data: { org, slug, from: firstOf(month), to: lastOf(month), occurrences } })
  )
  const free = new Map((value ?? []).filter(({ times }) => times.length).map(({ date, times }) => [date, times]))
  const date = chosenDate && free.has(chosenDate) ? chosenDate : ([...free.keys()][0] ?? null)
  const times = date ? free.get(date)! : []
  const start = time && times.includes(time) ? time : null
  const isWeekly = occurrences > 1

  const pick = (next: { time?: string | undefined; weeks?: number | undefined }) =>
    navigate({
      search: (previous) => ({ ...previous, time: undefined, ...next }),
      replace: true,
      resetScroll: false
    })

  const heading = date && (isWeekly ? `${weekdayName(date)}s` : formatLongDate(date))
  const noTimes = `No free times this month.${isWeekly ? " Try fewer weeks, or the next month." : ""}`
  const whyNoTimes = isLoading ? "Loading times" : noTimes

  return (
    <div className="picker" aria-busy={isLoading}>
      <div className="picker-panes">
        <div className="picker-about">
          <span className="avatars desktop-only">
            {hosts.map((name) => (
              <PersonAvatar key={name} name={name} size={40} />
            ))}
          </span>
          <div className="stack gap-1">
            <p className="muted desktop-only">{describeHosts(hosts, hosting)}</p>
            <h1>{title}</h1>
            <p className="muted phone-only">
              {durationMinutes} min with {describeHosts(hosts.map(firstName), hosting)} {atPlace(location)}
            </p>
            {!maxOccurrences || maxOccurrences === 1 ? <p className="muted desktop-only">{description}</p> : null}
          </div>
          <div className="picker-details desktop-only">
            <Detail icon={Clock3Icon}>{`${durationMinutes} min`}</Detail>
            <Detail icon={placeIcon(location)}>{location}</Detail>
            <Detail icon={GlobeIcon}>London time</Detail>
          </div>
          {maxOccurrences > 1 && (
            <Field className="picker-repeat">
              <FieldLabel htmlFor={id}>How often</FieldLabel>
              <Choice
                id={id}
                icon={<RepeatIcon />}
                items={repeatChoices(maxOccurrences)}
                value={String(occurrences)}
                onChange={(weeks) => void pick({ weeks: weeks === "1" ? undefined : Number(weeks) })}
              />
            </Field>
          )}
        </div>
        <div className="picker-date">
          <MonthCalendar
            month={month}
            onMonthChange={setMonth}
            today={today}
            lastDate={lastDate}
            isFree={(day) => free.has(day)}
            selected={date}
            also={date ? weeklyFrom(date, occurrences).slice(1) : []}
            onSelect={(next) => {
              setChosenDate(next)
              void pick({})
            }}
          />
        </div>
        <div className="picker-times">
          {date ? (
            <>
              <div>
                <h2>
                  {heading}
                  {isWeekly && <span className="phone-only">, free all {occurrences} weeks</span>}
                </h2>
                <p className="muted desktop-only">
                  {isWeekly ? `Free all ${occurrences} weeks` : count(times.length, "free time")}
                </p>
              </div>
              <TimeList
                label={`Free times, ${heading}`}
                times={times}
                selected={start}
                onSelect={(next) => void pick({ time: next })}
              />
            </>
          ) : (
            <output className="muted">
              {hasFailed ? "The times didn’t load. Reload the page to try again." : whyNoTimes}
            </output>
          )}
        </div>
      </div>
      <footer className="picker-footer">
        <div className="grow desktop-only" aria-live="polite">
          {start ? (
            <>
              <strong>
                {heading} at {formatTime(start)}
              </strong>
              <p className="muted">
                {isWeekly ? formatDates(weeklyFrom(dateOf(start), occurrences)) : `${durationMinutes} min, ${location}`}
              </p>
            </>
          ) : (
            <p className="muted">Pick a time to go on.</p>
          )}
        </div>
        <Button
          disabled={!start}
          onClick={() => void navigate({ search: (previous) => ({ ...previous, details: true }) })}
        >
          Continue
        </Button>
      </footer>
    </div>
  )
}
