import { previewDates } from "@better-apps/scheduling/client"
import { FieldError } from "@buildkitgg/shadcn"
import { format } from "date-fns"
import { inZone } from "../lib/dates"
import { count } from "../lib/words"
import { datesOf, type ClassValues } from "./classForm"

interface NewDatesProps {
  values: ClassValues
  timeZone: string
}

/** The dates a new class gets, or why it can't be on them. */
function readDates(values: ClassValues, timeZone: string): Date[] | string {
  try {
    return previewDates({ ...datesOf(values), timeZone, limit: 365 })
  } catch (error) {
    return error instanceof Error ? error.message : "Pick other dates."
  }
}

/** Days by month, such as "5, 7, 12" for "January 2027". */
function byMonth(dates: readonly Date[], timeZone: string): [month: string, days: string][] {
  const days = dates.map((date) => inZone(date, timeZone))
  const months = Map.groupBy(days, (day) => format(day, "MMMM yyyy"))
  return Array.from(months, ([month, own]) => [month, own.map((day) => format(day, "d")).join(", ")])
}

/** Shows a host which dates a class gets, while they're still picking. */
export function NewDates({ values, timeZone }: NewDatesProps) {
  const dates = readDates(values, timeZone)
  if (typeof dates === "string") {
    return <FieldError>{dates}</FieldError>
  }
  return (
    <section className="new-dates" aria-label="Dates of this class">
      <output>{count(dates.length, "date")}</output>
      <dl>
        {byMonth(dates, timeZone).map(([month, days]) => (
          <div key={month}>
            <dt>{month}</dt>
            <dd>{days}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}
