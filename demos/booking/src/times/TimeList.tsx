import { Button } from "@buildkitgg/shadcn"
import { formatTime } from "../lib/dates"

interface TimeListProps {
  /** What they're for, such as "Thursdays". */
  label: string
  times: readonly string[]
  selected: string | null
  onSelect: (start: string) => void
}

/** A day's free times, to pick one. */
export function TimeList({ label, times, selected, onSelect }: TimeListProps) {
  return (
    <ul className="time-list" aria-label={label}>
      {times.map((start) => (
        <li key={start}>
          <Button
            variant={start === selected ? "default" : "outline"}
            aria-pressed={start === selected}
            onClick={() => onSelect(start)}
          >
            {formatTime(start)}
          </Button>
        </li>
      ))}
    </ul>
  )
}
