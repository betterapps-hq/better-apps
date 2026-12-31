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

/** The same for one day or several in a row, from the first to the last. */
export type ChangedDays = Extract<HoursChange, { from: string }>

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

/** The changes with another one. The same dates again replace what was there. */
export function withChange(changes: readonly HoursChange[], added: ChangedDays): HoursChange[] {
  const same = changes.map(datesOf).findIndex(({ from, to }) => from === added.from && to === added.to)
  return same === -1 ? [...changes, added] : changes.with(same, added)
}
