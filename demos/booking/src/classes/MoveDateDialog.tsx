import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FieldError
} from "@buildkitgg/shadcn"
import { useState } from "react"
import { ChoiceField } from "../components/ChoiceField"
import { at, dateOf, formatLongDate, formatTime, timeOf } from "../lib/dates"
import { useAction } from "../lib/useAction"
import { count } from "../lib/words"
import { moveDate, type ClassDetails } from "../scheduling/host.functions"
import { monthOf } from "../times/calendarDates"
import { MonthCalendar } from "../times/MonthCalendar"
import { timeChoices } from "../times/timeChoices"

interface MoveDateDialogProps {
  classId: string
  date: ClassDetails["dates"][number]
  today: string
  onClose: () => void
}

/** Moves one date of a class, with everyone on it. */
export function MoveDateDialog({ classId, date, today, onClose }: MoveDateDialogProps) {
  const { id: dateId, start, people, waiting } = date
  const [day, setDay] = useState(dateOf(start))
  const [time, setTime] = useState(timeOf(start))
  const [month, setMonth] = useState(monthOf(start))
  const [error, setError] = useState<string | null>(null)
  const { isBusy, run } = useAction()
  const everyone = people.length + waiting.length

  async function move() {
    if (at(day, time) === start) {
      setError("Pick another date or time first.")
      return
    }
    setError(null)
    const moved = await run(() => moveDate({ data: { classId, dateId, start: at(day, time) } }), {
      done: `Moved to ${formatLongDate(day)}`,
      onRefused: setError
    })
    if (moved) {
      onClose()
    }
  }

  return (
    <Dialog open onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Move {formatLongDate(start)}</DialogTitle>
          <DialogDescription>
            Everyone keeps their seat.
            {everyone > 0 && ` We’ll email ${count(everyone, "person", "people")} the new date.`}
          </DialogDescription>
        </DialogHeader>
        <div className="move-date">
          <MonthCalendar
            month={month}
            onMonthChange={setMonth}
            today={today}
            isFree={(next) => next >= today}
            selected={day}
            onSelect={setDay}
          />
        </div>
        <ChoiceField label="Starts" items={timeChoices()} value={time} onChange={setTime} />
        {error && <FieldError role="alert">{error}</FieldError>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
          <Button aria-disabled={isBusy} onClick={() => void move()}>
            {at(day, time) === start ? "Move date" : `Move to ${formatLongDate(day)}, ${formatTime(time)}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
