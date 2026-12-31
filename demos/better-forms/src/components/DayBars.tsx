import type { CSSProperties } from "react"
import { useDates } from "../lib/useDates"
import { count } from "../lib/words"

export interface DayAmount {
  /** When the day began. */
  date: Date
  amount: number
}

interface DayBarsProps {
  /** The last days, with today last. */
  days: readonly DayAmount[]
  /** What's counted, such as "answer". */
  one: string
  many?: string
  /** How many days lie between two dates under the bars. */
  labelEvery: number
}

/** A bar for each day. The highest ones and today say their number, and the others do when they're pointed at. */
export function DayBars({ days, one, many, labelEvery }: DayBarsProps) {
  const dates = useDates()
  const highest = Math.max(1, ...days.map(({ amount }) => amount))
  return (
    <ol className="day-bars">
      {days.map(({ date, amount }, at) => {
        const isToday = at === days.length - 1
        const isLabeled = isToday || (at % labelEvery === 0 && days.length - at > labelEvery / 2)
        const isNumbered = amount > 0 && (amount === highest || isToday)
        return (
          <li key={date.getTime()} className={isToday ? "is-today" : ""}>
            <span className="visually-hidden">
              {isToday ? "Today" : dates.day(date)}: {count(amount, one, many)}
            </span>
            <span className={`day-amount ${isNumbered ? "" : "is-quiet"}`} aria-hidden="true">
              {amount}
            </span>
            <span
              className={`day-bar ${amount === 0 ? "is-empty" : ""}`}
              style={{ "--share": amount / highest } as CSSProperties}
              aria-hidden="true"
            />
            <span className={`day-label ${isLabeled ? "" : "is-quiet"}`} aria-hidden="true">
              {isToday ? "Today" : dates.shortDay(date)}
            </span>
          </li>
        )
      })}
    </ol>
  )
}
