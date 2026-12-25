import { addDays, addWeeks, format, startOfDay } from "date-fns"
import { isoDate } from "../lib/dates"
import type { Series } from "../lib/scheduling"
import { weekdayOf, type Weekday } from "../lib/weekdays"

/** What a class's form holds. Its fields have text, so numbers are text here too. */
export interface ClassValues {
  title: string
  description: string
  hostId: string
  location: string
  capacity: string
  question: string
  hasWaitlist: boolean
  /** How many minutes someone has to take a seat that opens. */
  confirmWithin: number
  // The rest is only for a new class.
  first: Date
  last: Date
  /** The days it's on, next to the first date's. */
  otherDays: Weekday[]
  startsAt: string
  durationMinutes: string
  signUpFor: "date" | "class"
}

export function valuesOf(series: Series | null, ownId: string): ClassValues {
  const today = startOfDay(new Date())
  return {
    title: series?.title ?? "",
    description: series?.description ?? "",
    hostId: series?.hosts[0]?.userId ?? ownId,
    location: series?.location ?? "",
    capacity: String(series?.capacity ?? 10),
    question: series?.data?.question ?? "",
    hasWaitlist: series ? series.waitlist !== null : true,
    confirmWithin: series?.waitlist?.confirmWithin ?? 60,
    first: addDays(today, 7),
    last: addWeeks(today, 9),
    otherDays: [],
    startsAt: "18:00",
    durationMinutes: "60",
    signUpFor: "date"
  }
}

/** What scheduling keeps of it, for all of its dates. */
export function settingsOf(values: ClassValues) {
  const { title, description, hostId, location, capacity, question, hasWaitlist, confirmWithin } = values
  return {
    title,
    description: description || null,
    hosts: [{ userId: hostId }],
    location: location || null,
    capacity: Number(capacity),
    // Whoever gets a seat hears it by email, and has a while to take it.
    waitlist: hasWaitlist ? { mustConfirm: true, confirmWithin } : null,
    data: { question }
  }
}

/** When a new class is: every week on some days, until a date. */
export const datesOf = ({ first, last, otherDays, startsAt, durationMinutes }: ClassValues) => ({
  startTime: `${isoDate(first)}T${startsAt}`,
  durationMinutes: Number(durationMinutes),
  recurrence: `FREQ=WEEKLY;BYDAY=${[weekdayOf(first), ...otherDays].join(",")};UNTIL=${format(last, "yyyyMMdd")}`
})
