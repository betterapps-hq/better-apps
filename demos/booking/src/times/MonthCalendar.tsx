import { Calendar } from "@buildkitgg/shadcn"
import { formatLongDate } from "../lib/dates"
import { firstOf, formatMonth, fromCalendarDate, monthOf, toCalendarDate } from "./calendarDates"

interface MonthCalendarProps {
  /** Such as `2027-01`. */
  month: string
  onMonthChange: (month: string) => void
  today: string
  /** The last date someone can go to. */
  lastDate?: string | null
  isFree: (date: string) => boolean
  selected: string | null
  /** Dates that come with the selected one, such as the same day in the next weeks. */
  also?: readonly string[]
  onSelect: (date: string) => void
}

/** A month to pick a free date from. */
export function MonthCalendar({
  month,
  onMonthChange,
  today,
  lastDate,
  isFree,
  selected,
  also = [],
  onSelect
}: MonthCalendarProps) {
  return (
    <Calendar
      className="month-calendar"
      mode="single"
      month={toCalendarDate(firstOf(month))}
      onMonthChange={(next) => onMonthChange(monthOf(fromCalendarDate(next)))}
      startMonth={toCalendarDate(firstOf(monthOf(today)))}
      endMonth={lastDate ? toCalendarDate(firstOf(monthOf(lastDate))) : undefined}
      today={toCalendarDate(today)}
      showOutsideDays={false}
      selected={selected ? toCalendarDate(selected) : undefined}
      onSelect={(next) => next && onSelect(fromCalendarDate(next))}
      disabled={(date) => !isFree(fromCalendarDate(date))}
      modifiers={{ also: (date) => also.includes(fromCalendarDate(date)) }}
      modifiersClassNames={{ also: "calendar-also" }}
      // The server and the browser write the same words, whatever their languages are.
      formatters={{ formatCaption: (date) => formatMonth(monthOf(fromCalendarDate(date))) }}
      labels={{
        labelDayButton: (date, { selected: isSelected }) =>
          `${formatLongDate(fromCalendarDate(date))}${isSelected ? ", selected" : ""}`
      }}
    />
  )
}
