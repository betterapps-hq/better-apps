import { Button, Switch } from "@buildkitgg/shadcn"
import { PlusIcon, Trash2Icon } from "lucide-react"
import { useRef } from "react"
import { addMinutes, at, formatTimes, timeOf } from "../lib/dates"
import type { TimeRange } from "../scheduling/types"
import { HoursRange } from "./HoursRange"

interface DayHoursProps {
  /** Such as "Monday". */
  name: string
  ranges: readonly TimeRange[]
  onChange: (ranges: TimeRange[]) => void
  isDisabled: boolean
}

const usualHours: TimeRange = ["09:00", "17:00"]

/** Hours after a day's only ones: an hour later, for up to three hours, or `null` when the day is too short. */
function nextRange([, end]: TimeRange): TimeRange | null {
  if (end >= "22:00") {
    return null
  }
  const from = timeOf(addMinutes(at("2027-01-01", end), 60))
  return [from, from >= "20:45" ? "23:45" : timeOf(addMinutes(at("2027-01-01", from), 180))]
}

/** One day of the week: whether someone can be booked, and up to two parts of the day when they can. */
export function DayHours({ name, ranges, onChange, isDisabled }: DayHoursProps) {
  const firstButton = useRef<HTMLButtonElement>(null)
  const [first] = ranges
  const next = first && nextRange(first)
  return (
    <li className="day-hours">
      <Switch
        aria-label={`${name} is available`}
        checked={ranges.length > 0}
        disabled={isDisabled}
        onCheckedChange={(isOn) => onChange(isOn ? [usualHours] : [])}
      />
      <span className="day-name">{name}</span>
      <div className="day-ranges">
        {ranges.map((range, index) => (
          // The hours have nothing but their place to tell them apart.
          <div key={index} className="row">
            <HoursRange
              label={ranges.length > 1 ? `${name}, part ${index + 1}` : name}
              hours={range}
              after={ranges[index - 1]?.[1]}
              before={ranges[index + 1]?.[0]}
              onChange={(changed) => onChange(ranges.map((other, place) => (place === index ? changed : other)))}
              isDisabled={isDisabled}
            />
            {!isDisabled &&
              (ranges.length > 1 ? (
                <Button
                  ref={index === 0 ? firstButton : undefined}
                  className="remove-hours"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Remove ${formatTimes(...range)} on ${name}`}
                  onClick={() => {
                    // The first button stays, so the keyboard keeps its place on this day.
                    firstButton.current?.focus()
                    onChange(ranges.filter((other) => other !== range))
                  }}
                >
                  <Trash2Icon />
                </Button>
              ) : (
                next && (
                  <Button
                    ref={firstButton}
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Add hours on ${name}`}
                    onClick={() => onChange([range, next])}
                  >
                    <PlusIcon />
                  </Button>
                )
              ))}
          </div>
        ))}
        {!first && <span className="muted">Unavailable</span>}
      </div>
    </li>
  )
}
