import type { WeeklyHours } from "@better-apps/scheduling"
import { weekdayName, weekdays } from "../lib/weekdays"
import { DayHours } from "./DayHours"

interface WeekHoursProps {
  hours: WeeklyHours
  onChange: (hours: WeeklyHours) => void
  isDisabled?: boolean
  /** Whether they're a building's, and not someone's. */
  isPlace?: boolean
}

/** The hours on each day of the week. */
export function WeekHours({ hours, onChange, isDisabled = false, isPlace }: WeekHoursProps) {
  return (
    <ul className="lined week-hours-list">
      {weekdays.map((day) => (
        <DayHours
          key={day}
          name={weekdayName(day)}
          ranges={hours[day] ?? []}
          onChange={(ranges) => onChange({ ...hours, [day]: ranges })}
          isDisabled={isDisabled}
          isPlace={isPlace}
        />
      ))}
    </ul>
  )
}
