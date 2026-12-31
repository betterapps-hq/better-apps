import { LoadError } from "../components/LoadError"
import { formatLongDate } from "../lib/dates"
import { MonthCalendar } from "./MonthCalendar"
import { TimeList } from "./TimeList"
import type { Times } from "./useTimes"

/** A month and its free times, in a dialog. */
export function TimePicker({ times }: { times: Times }) {
  const { state, isRefreshing, timeZone, month, showMonth, freeDates, day, pickDay, startTime, pickTime } = times
  const isLoading = state === "loading" || isRefreshing
  const whyNoTimes = isLoading ? "Loading times" : "No free times this month."
  const dayName = day?.slots[0] && formatLongDate(day.slots[0].startTime, timeZone)

  return (
    <div className="time-picker" aria-busy={isLoading}>
      <MonthCalendar
        month={month}
        onMonthChange={showMonth}
        free={freeDates}
        selected={day?.date ?? null}
        onSelect={pickDay}
      />
      <div className="time-picker-times">
        {day && dayName ? (
          <>
            <h3>{dayName}</h3>
            <TimeList label={dayName} slots={day.slots} timeZone={timeZone} selected={startTime} onSelect={pickTime} />
          </>
        ) : (
          (state === "error" && <LoadError of={times} />) || <output className="muted">{whyNoTimes}</output>
        )}
      </div>
    </div>
  )
}
