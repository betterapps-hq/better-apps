import { uniqBy } from "@buildkitgg/typescript-utils"
import { addDays, addWeeks, format, isAfter, isSameDay, startOfDay } from "date-fns"
import { isoDate } from "../lib/dates"
import type { Series } from "../lib/scheduling"
import { weekdayOf, type Weekday } from "../lib/weekdays"
import { placeOf, placeSettings } from "../locations/roomChoice"
import { chooseRoom, roomSettings, type RoomChoice, type RoomPlan } from "./roomPlan"

/** What a class's form holds. Its fields have text, so numbers are text here too. */
export interface ClassValues {
  title: string
  description: string
  hostId: string
  room: RoomChoice
  /** Where it is when that's not in a room. */
  location: string
  isLocationPublic: boolean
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
  /** The days with no class, such as holidays. `canSkip` says which of them still count. */
  daysOff: Date[]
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
    room: chooseRoom(placeOf(series)),
    location: series?.location ?? "",
    isLocationPublic: series?.isLocationPublic ?? false,
    capacity: String(series?.capacity ?? 10),
    question: series?.metadata?.question ?? "",
    hasWaitlist: series ? series.waitlist !== null : true,
    confirmWithin: series?.waitlist?.confirmWithin ?? 60,
    first: addDays(today, 7),
    last: addWeeks(today, 9),
    otherDays: [],
    daysOff: [],
    startsAt: "18:00",
    durationMinutes: "60",
    signUpFor: "date"
  }
}

/** What scheduling keeps of it, with the room that each of its dates gets. */
export function settingsOf(values: ClassValues, plan: Pick<RoomPlan, "dates" | "picked">) {
  const { roomId = values.room.picked, ...rooms } = roomSettings(plan)
  const { title, description, hostId, isLocationPublic, capacity, question, hasWaitlist, confirmWithin } = values
  return {
    title,
    description: description || null,
    hosts: [{ userId: hostId }],
    ...placeSettings(roomId, values.location),
    ...rooms,
    isLocationPublic,
    capacity: Number(capacity),
    // Whoever gets a seat hears it by email, and has a while to take it.
    waitlist: hasWaitlist ? { mustConfirm: true, confirmWithin } : null,
    metadata: { question }
  }
}

/** The days a new class repeats on. */
export type ClassDays = Pick<ClassValues, "first" | "last" | "otherDays">

/** Whether a new class would be on a day that it can skip, which is any but its first. */
export const canSkip = (day: Date, { first, last, otherDays }: ClassDays) =>
  isAfter(day, first) && !isAfter(day, last) && [weekdayOf(first), ...otherDays].includes(weekdayOf(day))

/** When a new class is: every week on some days until a date, but for the days off. */
export const datesOf = ({ daysOff, startsAt, durationMinutes, ...days }: ClassValues) => ({
  startTime: `${isoDate(days.first)}T${startsAt}`,
  durationMinutes: Number(durationMinutes),
  excludedDates: daysOff.filter((day) => canSkip(day, days)).map(isoDate),
  recurrence: `FREQ=WEEKLY;BYDAY=${[weekdayOf(days.first), ...days.otherDays].join(",")};UNTIL=${format(days.last, "yyyyMMdd")}`
})

/** The same class without some of its days, or `null` when that leaves none. */
export function withoutDays(
  { first, last, otherDays, daysOff }: Pick<ClassValues, "first" | "last" | "otherDays" | "daysOff">,
  days: readonly Date[],
  skipped: readonly Date[]
): Pick<ClassValues, "first" | "otherDays" | "daysOff"> | null {
  const next = days.find((day) => !skipped.some((other) => isSameDay(other, day)))
  if (!next) {
    return null
  }
  // A class can't skip its first date, so it starts on the first one that stays, and still repeats on the same days.
  const others = [weekdayOf(first), ...otherDays].filter((day) => day !== weekdayOf(next))
  const isOff = (day: Date) => canSkip(day, { first: next, last, otherDays: others })
  return { first: next, otherDays: others, daysOff: uniqBy([...daysOff, ...skipped], isoDate).filter(isOff) }
}
