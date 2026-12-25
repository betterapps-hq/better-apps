import { TZDate } from "@date-fns/tz"
import { startOfMonth } from "date-fns"
import { useState } from "react"
import { inZone, isoDate } from "../lib/dates"
import { useAvailability } from "../lib/scheduling"

interface TimesOptions {
  eventType: { id: string } | null
  timeZone: string
  /** The time that's picked already, such as from the page's address. */
  picked?: string | undefined
  /** Where to start looking, such as at the date that moves. */
  near?: string | undefined
  /** The booking that moves, so its own time doesn't block it. */
  bookingId?: string | undefined
  eventId?: string | undefined
  key?: string | undefined
}

/** A month of an event type's free times, and the one that's picked. */
export function useTimes({ eventType, timeZone, picked, near = picked, ...moving }: TimesOptions) {
  const [month, setMonth] = useState(() => startOfMonth(near ? new Date(near) : new Date()))
  const [pickedDay, setPickedDay] = useState<string | null>(null)
  const [startTime, setStartTime] = useState(picked ?? null)
  // The calendar has a month's days, and this is when they start and end where the times are shown.
  const startOf = (monthsLater: number) =>
    new Date(new TZDate(month.getFullYear(), month.getMonth() + monthsLater, 1, timeZone).getTime()).toISOString()
  const availability = useAvailability(
    eventType && {
      ...moving,
      eventTypeId: eventType.id,
      from: startOf(0),
      to: startOf(1),
      timeZone,
      refreshOnFocus: true
    }
  )
  const free = availability.days.filter(({ slots }) => slots.length > 0)
  // A picked time stays picked in another time zone, where it can be on another day.
  const around = startTime ?? (pickedDay ? null : near)
  const wantedDay = around ? isoDate(inZone(around, timeZone)) : pickedDay
  const day = free.find(({ date }) => date === wantedDay) ?? free[0] ?? null

  return {
    ...availability,
    timeZone,
    month,
    showMonth(next: Date) {
      setMonth(next)
      setStartTime(null)
    },
    freeDates: new Set(free.map(({ date }) => date)),
    /** The day that's open, with its times: the one that was picked, or the month's first. */
    day,
    pickDay(date: string) {
      setPickedDay(date)
      setStartTime(null)
    },
    /** The picked time, while it's still free. */
    startTime: day?.slots.some((slot) => slot.startTime === startTime) ? startTime : null,
    pickTime: setStartTime
  }
}

export type Times = ReturnType<typeof useTimes>
