import { Choice } from "../components/Choice"
import type { TimeRange } from "../scheduling/types"
import { endAfter, startChoices, timeChoices } from "../times/timeChoices"

interface HoursRangeProps {
  /** Whose or which hours, such as "Monday". */
  label: string
  hours: TimeRange
  onChange: (hours: TimeRange) => void
  /** When the hours before these end. */
  after?: string
  /** When the hours after these start. */
  before?: string
  isDisabled?: boolean
}

/** When some hours start and end. Only times that keep them in order are offered. */
export function HoursRange({ label, hours: [from, to], onChange, after, before, isDisabled }: HoursRangeProps) {
  return (
    <>
      <Choice
        className="time-choice"
        label={`${label}, from`}
        items={startChoices({ after, before, including: from })}
        value={from}
        onChange={(next) => onChange([next, next < to ? to : endAfter(next, before)])}
        isDisabled={isDisabled}
      />
      <span className="muted">to</span>
      <Choice
        className="time-choice"
        label={`${label}, to`}
        items={timeChoices({ after: from, before, including: to })}
        value={to}
        onChange={(next) => onChange([from, next])}
        isDisabled={isDisabled}
      />
    </>
  )
}
