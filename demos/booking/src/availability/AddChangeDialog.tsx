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
import type { ChangedDays } from "./hoursForm"
import type { TimeRange } from "./moreHours"

interface AddChangeDialogProps {
  onAdd: (change: ChangedDays) => void | Promise<void>
  /** Whether it's a building that's closed or open on those days, and not a person who's off. */
  isPlace?: boolean
  /** Why it wasn't saved, where adding one saves it. */
  writeError?: Error | null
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

const personWords = { title: "Add time off or a change", isOff: "Off all day", note: "half-term" }
const placeWords = { title: "Add a closed day or other hours", isOff: "Closed all day", note: "Easter" }

/** Takes days off, or gives them other hours. */
export function AddChangeDialog({ onAdd, isPlace, writeError = null, onClose }: AddChangeDialogProps) {
  const [today] = useState(() => new Date())
  const words = isPlace ? placeWords : personWords
  const form = useAppForm({
    defaultValues: emptyChange,
    onSubmit: async ({ value: { dates, isOff, hours, note } }) => {
      const picked = pickedOf(dates)
      if (picked) {
        await onAdd({ ...picked, hours: isOff ? [] : hours, note: note.trim() || null })
      }
    }
  })

  return (
    <Dialog open onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent>
        <form.AppForm>
          <DialogHeader>
            <DialogTitle>{words.title}</DialogTitle>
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
              <form.AppField name="isOff">{({ OnOff }) => <OnOff title={words.isOff} />}</form.AppField>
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
                <Text label="Note" placeholder={words.note} hint="Optional. Only your team sees it." maxLength={100} />
              )}
            </form.AppField>
            <form.Refusal error={writeError} />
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
