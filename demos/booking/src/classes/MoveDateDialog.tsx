import {
  Button,
  Calendar,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from "@buildkitgg/shadcn"
import { format, parseISO } from "date-fns"
import { useAppForm } from "../forms/useAppForm"
import { announce } from "../lib/announce"
import { formatLongDate, inZone, isoDate } from "../lib/dates"
import type { CalendarEvent, useEvent } from "../lib/scheduling"
import { warnOverlaps } from "../lib/warnOverlaps"
import { startChoices } from "../times/timeChoices"

interface MoveDateDialogProps {
  event: Pick<CalendarEvent, "startTime" | "timeZone">
  update: ReturnType<typeof useEvent>["update"]
  writeError: Error | null
  onClose: () => void
}

/** Moves one date of a class, with everyone on it. */
export function MoveDateDialog({ event, update, writeError, onClose }: MoveDateDialogProps) {
  const { startTime, timeZone } = event
  const start = inZone(startTime, timeZone)
  const form = useAppForm({
    defaultValues: { day: parseISO(isoDate(start)), time: format(start, "HH:mm") },
    onSubmit: async ({ value: { day, time } }) => {
      const moved = await update({ startTime: `${isoDate(day)}T${time}` })
      if (moved) {
        announce(`Moved to ${formatLongDate(moved.event.startTime, timeZone)}`)
        warnOverlaps(moved.overlaps, timeZone)
        onClose()
      }
    }
  })

  return (
    <Dialog open onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Move {formatLongDate(startTime, timeZone)}</DialogTitle>
          <DialogDescription>Everyone keeps their seat, and we’ll email them the new date.</DialogDescription>
        </DialogHeader>
        <form.AppForm>
          <form.Form className="stack gap-6">
            <div className="move-date">
              <form.Field name="day">
                {({ state: { value }, handleChange }) => (
                  <Calendar
                    className="month-calendar"
                    mode="single"
                    required
                    defaultMonth={value}
                    startMonth={new Date()}
                    disabled={{ before: new Date() }}
                    selected={value}
                    onSelect={handleChange}
                  />
                )}
              </form.Field>
            </div>
            <form.AppField name="time">{({ Choice }) => <Choice label="Starts" items={startChoices} />}</form.AppField>
            <form.Refusal error={writeError} />
            <DialogFooter>
              <Button variant="outline" onClick={onClose}>
                Close
              </Button>
              <form.Subscribe selector={({ isDefaultValue }) => isDefaultValue}>
                {(isSame) => <form.Submit isDisabled={isSame}>Move date</form.Submit>}
              </form.Subscribe>
            </DialogFooter>
          </form.Form>
        </form.AppForm>
      </DialogContent>
    </Dialog>
  )
}
