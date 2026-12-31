import { Switch } from "@buildkitgg/shadcn"
import { AddHoursButton } from "./AddHoursButton"
import { DayRanges } from "./DayRanges"
import { usualHours, type TimeRange } from "./moreHours"

interface DayHoursProps {
  /** Such as "Monday". */
  name: string
  ranges: readonly TimeRange[]
  onChange: (ranges: TimeRange[]) => void
  isDisabled: boolean
  /** Whether they're a building's, which is open or closed. */
  isPlace?: boolean | undefined
  /** Whether the day can have another part, such as after a break. */
  canSplit?: boolean | undefined
}

/** One day of the week: whether someone can be booked or a building is open, and when. */
export function DayHours({ name, ranges, onChange, isDisabled, isPlace = false, canSplit = true }: DayHoursProps) {
  return (
    <li className="day-hours">
      <Switch
        aria-label={`${name} is ${isPlace ? "open" : "available"}`}
        checked={ranges.length > 0}
        disabled={isDisabled}
        onCheckedChange={(isOn) => onChange(isOn ? [usualHours] : [])}
      />
      <span className="day-name">{name}</span>
      <DayRanges
        day={name}
        ranges={ranges}
        onChange={onChange}
        isDisabled={isDisabled}
        off={isPlace ? "Closed" : "Unavailable"}
      />
      {!isDisabled && canSplit && <AddHoursButton label={`Add hours on ${name}`} ranges={ranges} onChange={onChange} />}
    </li>
  )
}
