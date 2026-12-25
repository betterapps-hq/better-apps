import { Button, FieldError } from "@buildkitgg/shadcn"
import { formatShortDate } from "../lib/dates"
import { joinNames } from "../lib/words"

interface OtherWeeksProps {
  /** The weeks that can't be booked. */
  taken: string[]
  /** How many can. */
  left: number
  timeZone: string
  onBook: () => void
}

/** Says which weeks of a weekly booking are taken, and books the others. */
export function OtherWeeks({ taken, left, timeZone, onBook }: OtherWeeksProps) {
  return (
    <div className="stack gap-3" role="alert">
      <FieldError>
        {joinNames(taken.map((date) => formatShortDate(date, timeZone)))} {taken.length === 1 ? "isn’t" : "aren’t"} free
        at this time.
      </FieldError>
      <div>
        <Button variant="outline" onClick={onBook}>
          Book the other {left}
        </Button>
      </div>
    </div>
  )
}
