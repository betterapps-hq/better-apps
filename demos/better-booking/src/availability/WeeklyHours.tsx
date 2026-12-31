import type { WeeklyHours as Hours } from "@better-apps/scheduling"
import { Card, CardContent, CardHeader } from "@buildkitgg/shadcn"
import { TimeZoneField } from "../timeZones/TimeZoneField"
import { WeekHours } from "./WeekHours"

interface WeeklyHoursProps {
  hours: Hours
  onChange: (hours: Hours) => void
  timeZone: string
  onTimeZoneChange: (timeZone: string) => void
  isDisabled: boolean
}

/** The hours someone can be booked on each day of the week, and the time zone they're in. */
export function WeeklyHours({ hours, onChange, timeZone, onTimeZoneChange, isDisabled }: WeeklyHoursProps) {
  return (
    <Card>
      <CardHeader>
        <h2>Weekly hours</h2>
      </CardHeader>
      <CardContent className="stack gap-3">
        <TimeZoneField value={timeZone} onChange={onTimeZoneChange} isDisabled={isDisabled} />
        <WeekHours hours={hours} onChange={onChange} isDisabled={isDisabled} />
      </CardContent>
    </Card>
  )
}
