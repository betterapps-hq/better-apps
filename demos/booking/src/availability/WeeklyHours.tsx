import { Button, Card, CardContent, CardDescription, CardHeader, Switch } from "@buildkitgg/shadcn"
import { PlusIcon } from "lucide-react"
import { addMinutes, at, timeOf, weekdayNames, weekdays } from "../lib/dates"
import type { Schedule, TimeRange, Weekday } from "../scheduling/types"
import { TimeField } from "./TimeField"

interface WeeklyHoursProps {
  weekly: Schedule["weekly"]
  onChange: (weekly: Schedule["weekly"]) => void
  isDisabled: boolean
}

const usualHours: TimeRange = ["09:00", "17:00"]

/** Hours after a day's last ones: an hour later, for up to three hours, or `null` when the day is too short. */
function nextRange(ranges: readonly TimeRange[]): TimeRange | null {
  const end = ranges.at(-1)?.[1]
  if (end === undefined) {
    return usualHours
  }
  if (end >= "22:00") {
    return null
  }
  const from = timeOf(addMinutes(at("2027-01-01", end), 60))
  return [from, from >= "20:45" ? "23:45" : timeOf(addMinutes(at("2027-01-01", from), 180))]
}

/** The hours someone can be booked on each day of the week. */
export function WeeklyHours({ weekly, onChange, isDisabled }: WeeklyHoursProps) {
  const change = (day: Weekday, ranges: TimeRange[]) => onChange({ ...weekly, [day]: ranges })
  return (
    <Card>
      <CardHeader>
        <h2>Weekly hours</h2>
        <CardDescription>London time</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="lined">
          {weekdays.map((day) => {
            const ranges = weekly[day] ?? []
            const name = weekdayNames[day]
            const next = nextRange(ranges)
            return (
              <li key={day} className="day-hours">
                <Switch
                  aria-label={`${name} is available`}
                  checked={ranges.length > 0}
                  disabled={isDisabled}
                  onCheckedChange={(isOn) => change(day, isOn ? [usualHours] : [])}
                />
                <span className="day-name">{name}</span>
                <div className="day-ranges">
                  {ranges.length ? (
                    ranges.map(([from, to], index) => {
                      const which = ranges.length > 1 ? `${name}, part ${index + 1}` : name
                      const replace = (range: TimeRange) =>
                        change(
                          day,
                          ranges.map((other, place) => (place === index ? range : other))
                        )
                      const remove = () =>
                        change(
                          day,
                          ranges.filter((_, place) => place !== index)
                        )
                      return (
                        // The hours have nothing but their place to tell them apart.
                        <div key={index} className="row">
                          <TimeField
                            label={`${which}, from`}
                            value={from}
                            onChange={(value) => replace([value, to])}
                            onClear={remove}
                            isDisabled={isDisabled}
                          />
                          <span className="muted">to</span>
                          <TimeField
                            label={`${which}, to`}
                            value={to}
                            onChange={(value) => replace([from, value])}
                            onClear={remove}
                            isDisabled={isDisabled}
                          />
                        </div>
                      )
                    })
                  ) : (
                    <span className="muted">Unavailable</span>
                  )}
                </div>
                {ranges.length < 2 && next && !isDisabled && (
                  <Button
                    className="push"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Add hours on ${name}`}
                    onClick={() => change(day, [...ranges, next])}
                  >
                    <PlusIcon />
                  </Button>
                )}
              </li>
            )
          })}
        </ul>
      </CardContent>
    </Card>
  )
}
