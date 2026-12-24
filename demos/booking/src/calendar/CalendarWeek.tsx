import { addDays, dateOf, formatLongDate, minutesOf, timeOf, weekdayName } from "../lib/dates"
import type { CalendarEntry } from "../scheduling/host.functions"
import { CalendarEntryLink } from "./CalendarEntryLink"
import { hoursShown, placeEntries } from "./weekLayout"

interface CalendarWeekProps {
  monday: string
  now: string
  entries: readonly CalendarEntry[]
}

const hourName = (hour: number) => `${hour % 12 || 12} ${hour < 12 ? "AM" : "PM"}`

/** A week of bookings and classes: seven columns by the hour, or a list of days on a phone. */
export function CalendarWeek({ monday, now, entries }: CalendarWeekProps) {
  const { first, last } = hoursShown(entries)
  const today = dateOf(now)
  const nowHour = minutesOf(timeOf(now)) / 60 - first
  return (
    <div className="week" style={{ "--hours": last - first }}>
      <ol className="week-hours" aria-hidden="true">
        {Array.from({ length: last - first }, (_, index) => (
          <li key={index}>{hourName(first + index)}</li>
        ))}
      </ol>
      <ol className="week-days">
        {Array.from({ length: 7 }, (_, index) => addDays(monday, index)).map((date) => {
          const ofDay = entries.filter(({ start }) => dateOf(start) === date)
          return (
            <li key={date} data-today={date === today || undefined}>
              <h2 aria-label={formatLongDate(date)}>
                <span>
                  {weekdayName(date).slice(0, 3)} {Number(date.slice(8))}
                </span>
              </h2>
              <ul className="week-entries">
                {placeEntries(ofDay, first).map((placed) => (
                  <CalendarEntryLink key={placed.entry.id} placed={placed} />
                ))}
              </ul>
              {!ofDay.length && <p className="week-empty">Nothing booked</p>}
              {date === today && nowHour >= 0 && nowHour <= last - first && (
                <div className="week-now" style={{ "--start": nowHour }} aria-hidden="true" />
              )}
            </li>
          )
        })}
      </ol>
    </div>
  )
}
