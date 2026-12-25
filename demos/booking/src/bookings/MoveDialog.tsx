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
import { TextField } from "../components/TextField"
import { formatShortDate, formatTime } from "../lib/dates"
import { useAction } from "../lib/useAction"
import { firstName, nounOf } from "../lib/words"
import { getOpenTimes, requestMove, type BookingDetails } from "../scheduling/host.functions"
import { TimePicker } from "../times/TimePicker"

interface MoveDialogProps {
  booking: BookingDetails
  dateId: string
  onClose: () => void
}

/** Asks a guest to move one date to another time. It moves once they say yes. */
export function MoveDialog({ booking, dateId, onClose }: MoveDialogProps) {
  const { id, name, title, dates, now, eventTypeId } = booking
  const date = dates.find((entry) => entry.id === dateId)
  const [start, setStart] = useState<string | null>(null)
  const [comment, setComment] = useState("")
  const [error, setError] = useState<string | null>(null)
  const { isBusy, run } = useAction()
  if (!date || eventTypeId === null) {
    return null
  }

  async function send() {
    if (!start) {
      setError("Pick a new time first.")
      return
    }
    setError(null)
    const sent = await run(() => requestMove({ data: { bookingId: id, dateId, start, comment } }), {
      done: `We’ve asked ${firstName(name)}`,
      onRefused: setError
    })
    if (sent) {
      onClose()
    }
  }

  return (
    <Dialog open onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent className="time-dialog">
        <DialogHeader>
          <DialogTitle>
            Move the {nounOf(title)} on {formatShortDate(date.start)}
          </DialogTitle>
          <DialogDescription>
            It’s at {formatTime(date.start)}, and stays there until {firstName(name)} says yes to the new time.
          </DialogDescription>
        </DialogHeader>
        <TimePicker
          now={now}
          loadKey={dateId}
          near={date.start}
          load={async (from, to) => {
            const days = await getOpenTimes({ data: { eventTypeId, from, to, moving: { bookingId: id, dateId } } })
            return days.map((day) => ({ date: day.date, times: day.times.map((time) => time.start) }))
          }}
          selected={start}
          onSelect={setStart}
        />
        <TextField
          label="Say why"
          placeholder="I’m at a rehearsal that day."
          hint="Optional. It goes in the email."
          maxLength={500}
          value={comment}
          onChange={setComment}
        />
        {error && <FieldError role="alert">{error}</FieldError>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
          <Button aria-disabled={isBusy} onClick={() => void send()}>
            {start ? `Ask for ${formatShortDate(start)}, ${formatTime(start)}` : "Ask to move"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
