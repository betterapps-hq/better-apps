import { Choice } from "../components/Choice"
import { endAfter, hoursFrom, hoursTo } from "../times/timeChoices"
import type { TimeRange } from "./moreHours"

interface HoursRangeProps {
  /** Whose or which hours, such as "Monday". */
  label: string
  hours: TimeRange
  onChange: (hours: TimeRange) => void
  /** When the hours before these end. */
  after?: string | undefined
  /** When the hours after these start. */
  before?: string | undefined
  isDisabled?: boolean | undefined
}

/** When some hours start and end. Only times that keep them in order are offered. */
export function HoursRange({ label, hours: [from, to], onChange, after, before, isDisabled }: HoursRangeProps) {
  return (
    <>
      <Choice
        className="time-choice"
        label={`${label}, from`}
        items={hoursFrom(from, { after, before })}
        value={from}
        onChange={(next) => onChange([next, next < to ? to : endAfter(next, { before })])}
        isDisabled={isDisabled}
      />
      <span className="muted">to</span>
      <Choice
        className="time-choice"
        label={`${label}, to`}
        items={hoursTo(from, to, { before })}
        value={to}
        onChange={(next) => onChange([from, next])}
        isDisabled={isDisabled}
      />
    </>
  )
}
