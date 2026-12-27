import { groupByDay } from "@better-apps/scheduling/client"
import { format, parseISO } from "date-fns"
import { LoadError } from "../components/LoadError"
import { inZone, isoDate, midnightOf } from "../lib/dates"
import { useEvents } from "../lib/scheduling"
import { useEveryPage } from "../lib/useEveryPage"
import { CalendarEventLink } from "./CalendarEventLink"
import { placeEvents } from "./weekLayout"

interface CalendarWeekProps {
  monday: Date
  now: Date
  timeZone: string
  /** Only what this host has. */
  hostId: string | undefined
}

/** A week of bookings and classes: seven columns by the hour, or a list of days on a phone. */
export function CalendarWeek({ monday, now, timeZone, hostId }: CalendarWeekProps) {
  const [from, to] = [midnightOf(monday, timeZone), midnightOf(monday, timeZone, 7)]
  const week = useEveryPage(
    useEvents({
      from: from.toISOString(),
      to: to.toISOString(),
      hostId,
      limit: 100
    })
  )
  const { events, state } = week
  const days = groupByDay(events, { from, to, timeZone }).map(({ date, slots }) => ({
    day: parseISO(date),
    placed: placeEvents(slots, timeZone)
  }))
  const all = days.flatMap(({ placed }) => placed)
  // 9 AM to 8 PM, or more when something is earlier or later.
  const first = Math.min(9, ...all.map(({ start }) => Math.floor(start)))
  const last = Math.max(20, ...all.map(({ end }) => Math.ceil(end)))
  const today = inZone(now, timeZone)
  const nowHour = today.getHours() + today.getMinutes() / 60
  if (state === "error") {
    return <LoadError of={week} />
  }
  return (
    <div className="week" style={{ "--hours": last - first }} aria-busy={state === "loading"}>
      <ol className="week-hours" aria-hidden="true">
        {Array.from({ length: last - first }, (_, index) => (
          <li key={index}>{format(new Date(2027, 0, 1, first + index), "h a")}</li>
        ))}
      </ol>
      <ol className="week-days">
        {days.map(({ day, placed }) => {
          const isToday = isoDate(day) === isoDate(today)
          return (
            <li key={isoDate(day)} data-today={isToday || undefined}>
              <h2 aria-label={format(day, "EEEE, MMMM d")}>
                <span>{format(day, "EEE d")}</span>
              </h2>
              <ul className="week-entries">
                {placed.map((item) => (
                  <CalendarEventLink
                    key={item.event.id}
                    placed={item}
                    firstHour={first}
                    now={now}
                    timeZone={timeZone}
                  />
                ))}
              </ul>
              {!placed.length && <p className="week-empty">{state === "loading" ? "Loading" : "Nothing booked"}</p>}
              {isToday && nowHour >= first && nowHour <= last && (
                <div className="week-now" style={{ "--start": nowHour - first }} aria-hidden="true" />
              )}
            </li>
          )
        })}
      </ol>
    </div>
  )
}
