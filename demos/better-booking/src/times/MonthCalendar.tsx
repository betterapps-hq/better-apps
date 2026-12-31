import { parseISO } from "date-fns"
import { useState } from "react"
import { Calendar } from "../components/Calendar"
import { isoDate } from "../lib/dates"

interface MonthCalendarProps {
  month: Date
  onMonthChange: (month: Date) => void
  /** The dates with something to pick, such as `2027-01-14`. */
  free: ReadonlySet<string>
  selected: string | null
  onSelect: (date: string) => void
}

/** A month to pick a free date from. */
export function MonthCalendar({ month, onMonthChange, free, selected, onSelect }: MonthCalendarProps) {
  const [today] = useState(() => new Date())
  return (
    <Calendar
      className="month-calendar"
      mode="single"
      month={month}
      onMonthChange={onMonthChange}
      startMonth={today}
      showOutsideDays={false}
      selected={selected ? parseISO(selected) : undefined}
      onSelect={(day) => day && onSelect(isoDate(day))}
      disabled={(day) => !free.has(isoDate(day))}
    />
  )
}
