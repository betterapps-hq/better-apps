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
import { formatLongDate, formatShortDate, formatTime, joinNames } from "../lib/dates"
import { useAction } from "../lib/useAction"
import { nounOf } from "../lib/words"
import { getMoveTimes, moveMyDate, type MyBooking } from "../scheduling/guest.functions"
import { TimePicker } from "../times/TimePicker"

interface MoveMyDateDialogProps {
  booking: MyBooking
  dateId: string
  onClose: () => void
}

/** Moves one of a guest's dates to another free time. */
export function MoveMyDateDialog({ booking, dateId, onClose }: MoveMyDateDialogProps) {
  const { id: bookingId, title, hosts, now, lastDate, dates } = booking
  const date = dates.find(({ id }) => id === dateId)
  const [start, setStart] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const { isBusy, run } = useAction()
  if (!date) {
    return null
  }

  async function move() {
    if (!start) {
      setError("Pick a new time first.")
      return
    }
    setError(null)
    const moved = await run(() => moveMyDate({ data: { bookingId, dateId, start } }), {
      done: `Moved to ${formatShortDate(start)}, ${formatTime(start)}`,
      onRefused: setError
    })
    if (moved) {
      onClose()
    }
  }

  return (
    <Dialog open onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent className="time-dialog">
        <DialogHeader>
          <DialogTitle>
            Move your {nounOf(title)} on {formatLongDate(date.start)}
          </DialogTitle>
          <DialogDescription>
            These are the times {joinNames(hosts.map(({ name }) => name))} {hosts.length > 1 ? "are" : "is"} free.
          </DialogDescription>
        </DialogHeader>
        <TimePicker
          now={now}
          lastDate={lastDate}
          loadKey={dateId}
          near={date.start}
          load={(from, to) => getMoveTimes({ data: { bookingId, dateId, from, to } })}
          selected={start}
          onSelect={setStart}
        />
        {error && <FieldError role="alert">{error}</FieldError>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
          <Button aria-disabled={isBusy} onClick={() => void move()}>
            {start ? `Move to ${formatShortDate(start)}, ${formatTime(start)}` : "Move"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
