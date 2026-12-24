import { useState } from "react"
import { dateOf, formatDay } from "../lib/dates"
import { useLoaded } from "../lib/useLoaded"
import { firstOf, lastOf, monthOf, weeklyFrom } from "./calendarDates"
import { MonthCalendar } from "./MonthCalendar"
import { TimeList } from "./TimeList"

interface TimePickerProps {
  now: string
  lastDate?: string | null
  /** What the times are for. They load again when it changes. */
  loadKey: string
  load: (from: string, to: string) => Promise<{ date: string; times: string[] }[]>
  /** How many weeks in a row it repeats. */
  occurrences?: number
  /** Where to start looking, such as the date that's moving. */
  near?: string
  selected: string | null
  onSelect: (start: string | null) => void
}

/** A month and its free times, in a dialog. */
export function TimePicker({
  now,
  lastDate,
  loadKey,
  load,
  occurrences = 1,
  near,
  selected,
  onSelect
}: TimePickerProps) {
  const today = dateOf(now)
  const [month, setMonth] = useState(monthOf(near ?? today))
  const [chosenDate, setChosenDate] = useState(near ? dateOf(near) : null)
  const {
    value: days,
    hasFailed,
    isLoading
  } = useLoaded(`${loadKey} ${month}`, () => load(firstOf(month), lastOf(month)))
  const free = new Map((days ?? []).filter(({ times }) => times.length).map(({ date, times }) => [date, times]))
  const date = chosenDate && free.has(chosenDate) ? chosenDate : ([...free.keys()][0] ?? null)
  const whyNoTimes = isLoading ? "Loading times" : "No free times this month."

  return (
    <div className="time-picker" aria-busy={isLoading}>
      <MonthCalendar
        month={month}
        onMonthChange={(next) => {
          setMonth(next)
          onSelect(null)
        }}
        today={today}
        lastDate={lastDate}
        isFree={(day) => free.has(day)}
        selected={date}
        also={date ? weeklyFrom(date, occurrences).slice(1) : []}
        onSelect={(next) => {
          setChosenDate(next)
          onSelect(null)
        }}
      />
      <div className="time-picker-times">
        {date ? (
          <>
            <h3>{formatDay(date, now)}</h3>
            <TimeList label="Free times" times={free.get(date) ?? []} selected={selected} onSelect={onSelect} />
          </>
        ) : (
          <output className="muted">{hasFailed ? "The times didn’t load. Try another month." : whyNoTimes}</output>
        )}
      </div>
    </div>
  )
}
