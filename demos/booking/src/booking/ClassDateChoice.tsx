import { Button, Checkbox } from "@buildkitgg/shadcn"
import { formatDay } from "../lib/dates"
import { count } from "../lib/words"
import type { BookableClass } from "../scheduling/guest.functions"

interface ClassDateChoiceProps {
  date: BookableClass["dates"][number]
  now: string
  /** Whether people sign up for every date at once, so there's nothing to pick. */
  isWhole: boolean
  hasWaitlist: boolean
  isPicked: boolean
  onPick: (isPicked: boolean) => void
}

/** One date of a class, to pick while it has seats, or to wait for once it's full. */
export function ClassDateChoice({ date, now, isWhole, hasWaitlist, isPicked, onPick }: ClassDateChoiceProps) {
  const { start, seatsLeft } = date
  const day = formatDay(start, now)
  if (isWhole) {
    return <div className="class-date-choice">{day}</div>
  }
  const isFull = seatsLeft === 0
  return (
    <div className="class-date-choice" data-full={isFull || undefined}>
      <label className="grow">
        <Checkbox
          checked={isPicked && !isFull}
          disabled={isFull}
          onCheckedChange={onPick}
          aria-label={`${day}, ${isFull ? "full" : `${count(seatsLeft, "seat")} left`}`}
        />
        <strong>{day}</strong>
        {!isFull && <span className="muted push">{count(seatsLeft, "seat")} left</span>}
      </label>
      {isFull &&
        (hasWaitlist ? (
          <Button
            variant={isPicked ? "default" : "outline"}
            size="sm"
            aria-pressed={isPicked}
            aria-label={`${isPicked ? "Joining" : "Join"} waitlist for ${day}`}
            onClick={() => onPick(!isPicked)}
          >
            {isPicked ? "Joining waitlist" : "Join waitlist"}
          </Button>
        ) : (
          <span className="muted">Full</span>
        ))}
    </div>
  )
}
