import { addDays, monthName } from "../lib/dates"

/** A date as the calendar component takes it: midnight where the browser is. */
export function toCalendarDate(date: string): Date {
  return new Date(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)))
}

export function fromCalendarDate(date: Date): string {
  const two = (value: number) => String(value).padStart(2, "0")
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`
}

/** A date's month, such as `2027-01`. */
export const monthOf = (date: string) => date.slice(0, 7)

export const firstOf = (month: string) => `${month}-01`

/** The last date of a month. */
export function lastOf(month: string): string {
  return addDays(firstOf(monthOf(addDays(firstOf(month), 31))), -1)
}

/** Such as "January 2027". */
export const formatMonth = (month: string) => `${monthName(firstOf(month))} ${month.slice(0, 4)}`

/** The same day of the week, some weeks in a row. */
export const weeklyFrom = (date: string, occurrences: number) =>
  Array.from({ length: occurrences }, (_, index) => addDays(date, index * 7))
