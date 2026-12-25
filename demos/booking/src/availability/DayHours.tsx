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
}

/** One day of the week: whether someone can be booked, and when. */
export function DayHours({ name, ranges, onChange, isDisabled }: DayHoursProps) {
  return (
    <li className="day-hours">
      <Switch
        aria-label={`${name} is available`}
        checked={ranges.length > 0}
        disabled={isDisabled}
        onCheckedChange={(isOn) => onChange(isOn ? [usualHours] : [])}
      />
      <span className="day-name">{name}</span>
      <DayRanges day={name} ranges={ranges} onChange={onChange} isDisabled={isDisabled} />
      {!isDisabled && <AddHoursButton label={`Add hours on ${name}`} ranges={ranges} onChange={onChange} />}
    </li>
  )
}
