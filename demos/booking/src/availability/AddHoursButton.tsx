import { Button } from "@buildkitgg/shadcn"
import { PlusIcon } from "lucide-react"
import type { TimeRange } from "../scheduling/types"
import { moreHours } from "./moreHours"

interface AddHoursButtonProps {
  /** The accessible name, such as "Add hours on Monday". */
  label: string
  ranges: readonly TimeRange[]
  onChange: (ranges: TimeRange[]) => void
}

/** Adds another part to a day's hours, until the day is full. */
export function AddHoursButton({ label, ranges, onChange }: AddHoursButtonProps) {
  const more = moreHours(ranges)
  return (
    <Button
      className="add-hours"
      variant="ghost"
      size="icon-sm"
      aria-label={label}
      aria-disabled={!more}
      onClick={() => more && onChange(more)}
    >
      <PlusIcon />
    </Button>
  )
}
