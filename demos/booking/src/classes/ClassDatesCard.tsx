import { Calendar, Card, CardContent, CardDescription, CardHeader } from "@buildkitgg/shadcn"
import { formatMonthDay } from "../lib/dates"
import { count } from "../lib/words"
import { formatMonth, fromCalendarDate, monthOf, toCalendarDate } from "../times/calendarDates"

interface ClassDatesCardProps {
  dates: readonly string[]
  skip: { from: string; to: string } | null
  today: string
}

/** The dates a new class will have, in the months they fall in. */
export function ClassDatesCard({ dates, skip, today }: ClassDatesCardProps) {
  const [first] = dates
  const last = dates.at(-1)
  return (
    <Card>
      <CardHeader>
        <h2 aria-live="polite">{count(dates.length, "class", "classes")}</h2>
        <CardDescription>
          {first && last ? `${formatMonthDay(first)} to ${formatMonthDay(last)}` : "Pick the days it repeats on."}
        </CardDescription>
      </CardHeader>
      <CardContent className="class-months">
        <Calendar
          key={monthOf(first ?? today)}
          className="month-calendar"
          numberOfMonths={2}
          defaultMonth={toCalendarDate(first ?? today)}
          today={undefined}
          showOutsideDays={false}
          modifiers={{
            on: dates.map(toCalendarDate),
            off: skip ? { from: toCalendarDate(skip.from), to: toCalendarDate(skip.to) } : []
          }}
          modifiersClassNames={{ on: "calendar-on", off: "calendar-off" }}
          formatters={{ formatCaption: (date) => formatMonth(monthOf(fromCalendarDate(date))) }}
        />
      </CardContent>
    </Card>
  )
}
