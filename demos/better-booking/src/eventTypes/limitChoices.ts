import type { ChoiceItem } from "../components/Choice"
import { count } from "../lib/words"

/** Such as "15 minutes", "4 hours" or "2 days". */
export function formatMinutes(minutes: number): string {
  if (minutes % 1440 === 0) {
    return count(minutes / 1440, "day")
  }
  return minutes % 60 === 0 ? count(minutes / 60, "hour") : count(minutes, "minute")
}

/** The usual values with the one in use, each with its name. */
function choices(values: readonly number[], current: number, name: (value: number) => string): ChoiceItem<string>[] {
  return [...new Set([...values, current])]
    .toSorted((one, other) => one - other)
    .map((value) => ({ value: String(value), label: name(value) }))
}

export const lengthChoices = (current: number) => choices([15, 20, 30, 45, 60, 90, 120], current, formatMinutes)

export const noticeChoices = (current: number) =>
  choices([0, 60, 120, 240, 720, 1440, 2880, 10_080], current, (minutes) => (minutes ? formatMinutes(minutes) : "None"))

export const daysAheadChoices = (current: number) =>
  choices([14, 30, 60, 90, 180, 365], current, (days) => count(days, "day"))

export const breakChoices = (current: number) =>
  choices([0, 5, 10, 15, 30, 60], current, (minutes) => (minutes ? formatMinutes(minutes) : "None"))

/** 0 stands for no limit. */
export const perDayChoices = (current: number) =>
  choices([0, 1, 2, 3, 4, 5, 6, 8, 10], current, (most) => (most ? `${most} per host` : "No limit"))

export const weeksChoices = (current: number) =>
  choices([2, 4, 6, 8, 12, 26, 52], current, (weeks) => count(weeks, "week"))
