import {
  Button,
  Calendar,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FieldError
} from "@buildkitgg/shadcn"
import { useState, type FormEvent } from "react"
import { SwitchSetting } from "../components/SwitchSetting"
import { TextField } from "../components/TextField"
import { formatRange } from "../lib/dates"
import type { HoursChange } from "../scheduling/types"
import { fromCalendarDate, toCalendarDate } from "../times/calendarDates"
import { TimeField } from "./TimeField"

interface AddChangeDialogProps {
  today: string
  onAdd: (change: HoursChange) => void
  onClose: () => void
}

/** Takes days off, or gives them other hours. */
export function AddChangeDialog({ today, onAdd, onClose }: AddChangeDialogProps) {
  const [dates, setDates] = useState<{ from: string; to: string } | null>(null)
  const [isOff, setOff] = useState(true)
  const [from, setFrom] = useState("09:00")
  const [to, setTo] = useState("12:30")
  const [note, setNote] = useState("")
  const [error, setError] = useState<string | null>(null)

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    // The dialog is inside the page's form in React's tree, so the page would save too.
    event.stopPropagation()
    if (!dates) {
      setError("Pick a date first.")
    } else if (!isOff && to <= from) {
      setError("The hours end before they start.")
    } else {
      onAdd({ ...dates, hours: isOff ? [] : [[from, to]], note: note.trim() })
    }
  }

  return (
    <Dialog open onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add time off or a change</DialogTitle>
          <DialogDescription>
            {dates ? formatRange(dates.from, dates.to) : "Pick a date, or the first and last ones."}
          </DialogDescription>
        </DialogHeader>
        <form className="stack gap-6" onSubmit={handleSubmit}>
          <div className="move-date">
            <Calendar
              className="month-calendar"
              mode="range"
              startMonth={toCalendarDate(today)}
              disabled={{ before: toCalendarDate(today) }}
              today={toCalendarDate(today)}
              defaultMonth={toCalendarDate(today)}
              selected={dates ? { from: toCalendarDate(dates.from), to: toCalendarDate(dates.to) } : undefined}
              onSelect={(next) =>
                setDates(
                  next?.from ? { from: fromCalendarDate(next.from), to: fromCalendarDate(next.to ?? next.from) } : null
                )
              }
            />
          </div>
          <div className="stack gap-3">
            <SwitchSetting title="Off all day" isOn={isOff} onChange={setOff} />
            {!isOff && (
              <div className="row">
                <TimeField label="From" value={from} onChange={setFrom} />
                <span className="muted">to</span>
                <TimeField label="To" value={to} onChange={setTo} />
              </div>
            )}
          </div>
          <TextField
            label="Note"
            placeholder="half-term"
            hint="Optional. Only your team sees it."
            maxLength={100}
            value={note}
            onChange={setNote}
          />
          {error && <FieldError role="alert">{error}</FieldError>}
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit">Add</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
