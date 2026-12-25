import { Card, CardContent, CardDescription, CardHeader } from "@buildkitgg/shadcn"
import { weekdayNames, weekdays } from "../lib/dates"
import type { Schedule } from "../scheduling/types"
import { DayHours } from "./DayHours"

interface WeeklyHoursProps {
  weekly: Schedule["weekly"]
  onChange: (weekly: Schedule["weekly"]) => void
  isDisabled: boolean
}

/** The hours someone can be booked on each day of the week. */
export function WeeklyHours({ weekly, onChange, isDisabled }: WeeklyHoursProps) {
  return (
    <Card>
      <CardHeader>
        <h2>Weekly hours</h2>
        <CardDescription>London time</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="lined">
          {weekdays.map((day) => (
            <DayHours
              key={day}
              name={weekdayNames[day]}
              ranges={weekly[day] ?? []}
              onChange={(ranges) => onChange({ ...weekly, [day]: ranges })}
              isDisabled={isDisabled}
            />
          ))}
        </ul>
      </CardContent>
    </Card>
  )
}
