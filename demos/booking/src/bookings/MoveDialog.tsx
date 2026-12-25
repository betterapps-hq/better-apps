import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from "@buildkitgg/shadcn"
import { useAppForm } from "../forms/useAppForm"
import { announce } from "../lib/announce"
import { formatShortDate, formatTime } from "../lib/dates"
import type { BookingEvent, useBooking } from "../lib/scheduling"
import { firstName } from "../lib/words"
import { TimePicker } from "../times/TimePicker"
import { useTimes } from "../times/useTimes"
import { useHostTimeZone } from "../timeZones/useHostTimeZone"

interface MoveDialogProps {
  /** The date to move. */
  event: BookingEvent
  bookingId: string
  /** Who booked it. */
  name: string
  requestReschedule: ReturnType<typeof useBooking>["requestReschedule"]
  writeError: Error | null
  onClose: () => void
}

/** Asks a guest to move one date to another time. It moves once they say yes. */
export function MoveDialog({ event, bookingId, name, requestReschedule, writeError, onClose }: MoveDialogProps) {
  const timeZone = useHostTimeZone()
  const times = useTimes({
    eventType: event.eventTypeId ? { id: event.eventTypeId } : null,
    timeZone,
    near: event.startTime,
    bookingId,
    eventId: event.id
  })
  const { startTime } = times
  const form = useAppForm({
    defaultValues: { comment: "" },
    onSubmit: async ({ value: { comment } }) => {
      if (
        startTime &&
        (await requestReschedule({
          eventId: event.id,
          answer: "maybe",
          comment: comment || undefined,
          proposedTime: { startTime }
        }))
      ) {
        announce(`We’ve asked ${firstName(name)}`)
        onClose()
      }
    }
  })

  return (
    <Dialog open onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent className="time-dialog">
        <DialogHeader>
          <DialogTitle>Move {formatShortDate(event.startTime, timeZone)}</DialogTitle>
          <DialogDescription>
            It’s at {formatTime(event.startTime, timeZone)}, and stays there until {firstName(name)} says yes to the new
            time.
          </DialogDescription>
        </DialogHeader>
        <form.AppForm>
          <form.Form className="stack gap-6">
            <TimePicker times={times} />
            <form.AppField name="comment">
              {({ Text }) => (
                <Text
                  label="Say why"
                  placeholder="I’m at a rehearsal that day."
                  hint="Optional. It goes in the email."
                  maxLength={500}
                />
              )}
            </form.AppField>
            <form.Refusal error={writeError} />
            <DialogFooter>
              <Button variant="outline" onClick={onClose}>
                Close
              </Button>
              <form.Submit isDisabled={!startTime}>
                {startTime
                  ? `Ask for ${formatShortDate(startTime, timeZone)}, ${formatTime(startTime, timeZone)}`
                  : "Pick a time first"}
              </form.Submit>
            </DialogFooter>
          </form.Form>
        </form.AppForm>
      </DialogContent>
    </Dialog>
  )
}
