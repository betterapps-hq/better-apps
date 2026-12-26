import type { DateOverride, WeeklyHours } from "@better-apps/scheduling"
import type { Schedule } from "../lib/scheduling"
import { usualHours } from "./moreHours"

const usualWeek: WeeklyHours = {
  MO: [usualHours],
  TU: [usualHours],
  WE: [usualHours],
  TH: [usualHours],
  FR: [usualHours]
}

/** Dates that differ from someone's usual week, such as a day off. */
export type HoursChange = DateOverride

/** What the hours page's form holds. */
export interface HoursValues {
  timeZone: string
  hours: WeeklyHours
  overrides: readonly HoursChange[]
}

/** Someone's hours, or the usual ones to start from before they have any. */
export function valuesOf(schedule: Schedule | null, timeZone: string): HoursValues {
  if (!schedule) {
    return { timeZone, hours: usualWeek, overrides: [] }
  }
  return { timeZone: schedule.timeZone, hours: schedule.hours, overrides: schedule.overrides }
}

/** The first and last dates of a change. */
export const datesOf = ({ date, from, to }: HoursChange) =>
  date === undefined ? { from, to } : { from: date, to: date }
