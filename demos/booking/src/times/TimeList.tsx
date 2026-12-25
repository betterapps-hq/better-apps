import { Button } from "@buildkitgg/shadcn"
import { formatTime } from "../lib/dates"

interface TimeListProps {
  /** What they're for, such as "Thursday, January 14". */
  label: string
  slots: readonly { startTime: string }[]
  timeZone: string
  selected: string | null
  onSelect: (startTime: string) => void
}

/** A day's free times, to pick one. */
export function TimeList({ label, slots, timeZone, selected, onSelect }: TimeListProps) {
  return (
    <ul className="time-list" aria-label={label}>
      {slots.map(({ startTime }) => (
        <li key={startTime}>
          <Button
            variant={startTime === selected ? "default" : "outline"}
            aria-pressed={startTime === selected}
            onClick={() => onSelect(startTime)}
          >
            {formatTime(startTime, timeZone)}
          </Button>
        </li>
      ))}
    </ul>
  )
}
