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
import { useState } from "react"
import { useAppForm } from "../forms/useAppForm"
import { formatRange, isoDate } from "../lib/dates"
import { AddHoursButton } from "./AddHoursButton"
import { DayRanges } from "./DayRanges"
import type { HoursChange } from "./hoursForm"
import type { TimeRange } from "./moreHours"

interface AddChangeDialogProps {
  onAdd: (change: Extract<HoursChange, { from: string }>) => void
  onClose: () => void
}

/** The first and last days picked in the calendar. */
interface DateRange {
  from: Date | undefined
  to?: Date | undefined
}

interface ChangeValues {
  dates: DateRange | undefined
  isOff: boolean
  hours: readonly TimeRange[]
  note: string
}

const emptyChange: ChangeValues = { dates: undefined, isOff: true, hours: [["09:00", "12:30"]], note: "" }

/** The first and last dates that are picked, or `null` before there are any. */
const pickedOf = (dates: DateRange | undefined) =>
  dates?.from ? { from: isoDate(dates.from), to: isoDate(dates.to ?? dates.from) } : null

/** Takes days off, or gives them other hours. */
export function AddChangeDialog({ onAdd, onClose }: AddChangeDialogProps) {
  const [today] = useState(() => new Date())
  const form = useAppForm({
    defaultValues: emptyChange,
    onSubmit: ({ value: { dates, isOff, hours, note } }) => {
      const picked = pickedOf(dates)
      if (picked) {
        onAdd({ ...picked, hours: isOff ? [] : hours, note: note.trim() || null })
      }
    }
  })

  return (
    <Dialog open onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent>
        <form.AppForm>
          <DialogHeader>
            <DialogTitle>Add time off or a change</DialogTitle>
            <DialogDescription>
              <form.Subscribe selector={({ values }) => values.dates}>
                {(dates) => {
                  const picked = pickedOf(dates)
                  return picked ? formatRange(picked.from, picked.to) : "Pick a date, or the first and last ones."
                }}
              </form.Subscribe>
            </DialogDescription>
          </DialogHeader>
          <form.Form className="stack gap-6">
            <div className="move-date">
              <form.Field name="dates">
                {({ state: { value }, handleChange }) => (
                  <Calendar
                    className="month-calendar"
                    mode="range"
                    startMonth={today}
                    disabled={{ before: today }}
                    selected={value}
                    onSelect={handleChange}
                  />
                )}
              </form.Field>
            </div>
            <div className="stack gap-3">
              <form.AppField name="isOff">{({ OnOff }) => <OnOff title="Off all day" />}</form.AppField>
              <form.Subscribe selector={({ values }) => values.isOff}>
                {(isOff) =>
                  !isOff && (
                    <form.Field name="hours">
                      {({ state: { value }, handleChange }) => (
                        <div className="other-hours">
                          <DayRanges ranges={value} onChange={handleChange} />
                          <AddHoursButton label="Add hours" ranges={value} onChange={handleChange} />
                        </div>
                      )}
                    </form.Field>
                  )
                }
              </form.Subscribe>
            </div>
            <form.AppField name="note">
              {({ Text }) => (
                <Text label="Note" placeholder="half-term" hint="Optional. Only your team sees it." maxLength={100} />
              )}
            </form.AppField>
            <DialogFooter>
              <Button variant="outline" onClick={onClose}>
                Cancel
              </Button>
              <form.Subscribe selector={({ values }) => values.dates?.from === undefined}>
                {(isEmpty) => <form.Submit isDisabled={isEmpty}>{isEmpty ? "Pick a date first" : "Add"}</form.Submit>}
              </form.Subscribe>
            </DialogFooter>
          </form.Form>
        </form.AppForm>
      </DialogContent>
    </Dialog>
  )
}
