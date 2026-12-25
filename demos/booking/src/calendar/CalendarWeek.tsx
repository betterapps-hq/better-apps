import { addDays, format, isSameDay } from "date-fns"
import { formatLongDate, inZone, isoDate } from "../lib/dates"
import type { CalendarEvent } from "../lib/scheduling"
import { CalendarEventLink } from "./CalendarEventLink"
import { placeEvents } from "./weekLayout"

interface CalendarWeekProps {
  monday: Date
  now: Date
  timeZone: string
  /** The soonest first. */
  events: readonly CalendarEvent[]
}

/** A week of bookings and classes: seven columns by the hour, or a list of days on a phone. */
export function CalendarWeek({ monday, now, timeZone, events }: CalendarWeekProps) {
  const days = Array.from({ length: 7 }, (_, index) => {
    const day = addDays(monday, index)
    return {
      day,
      placed: placeEvents(
        events.filter(({ startTime }) => isSameDay(inZone(startTime, timeZone), day)),
        timeZone
      )
    }
  })
  const all = days.flatMap(({ placed }) => placed)
  // 9 AM to 8 PM, or more when something is earlier or later.
  const first = Math.min(9, ...all.map(({ start }) => Math.floor(start)))
  const last = Math.max(20, ...all.map(({ end }) => Math.ceil(end)))
  const today = inZone(now, timeZone)
  const nowHour = today.getHours() + today.getMinutes() / 60
  return (
    <div className="week" style={{ "--hours": last - first }}>
      <ol className="week-hours" aria-hidden="true">
        {Array.from({ length: last - first }, (_, index) => (
          <li key={index}>{format(new Date(2027, 0, 1, first + index), "h a")}</li>
        ))}
      </ol>
      <ol className="week-days">
        {days.map(({ day, placed }) => {
          const isToday = isSameDay(day, today)
          return (
            <li key={isoDate(day)} data-today={isToday || undefined}>
              <h2 aria-label={formatLongDate(day, timeZone)}>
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
              {!placed.length && <p className="week-empty">Nothing booked</p>}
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
