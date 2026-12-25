import { addDays, daysBetween, weekdayOf } from "../lib/dates"
import type { Weekday } from "./types"

/** The most dates one class can have. */
export const maxClassDates = 200

export interface ClassPattern {
  days: readonly Weekday[]
  from: string
  until: string
  /** Dates to leave out, such as a school holiday. */
  skip: { from: string; to: string } | null
}

/** The dates a weekly class falls on, for the form that shows them and the server that saves them. */
export function classDates({ days, from, until, skip }: ClassPattern): string[] {
  const length = Math.min(daysBetween(from, until), 730)
  return Array.from({ length: Math.max(0, length + 1) }, (_, index) => addDays(from, index)).filter(
    (date) => days.includes(weekdayOf(date)) && !(skip && skip.from <= date && date <= skip.to)
  )
}
