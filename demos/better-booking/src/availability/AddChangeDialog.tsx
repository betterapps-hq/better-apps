import { Button, DialogFooter } from "@buildkitgg/shadcn"
import { InputField, SwitchField } from "@buildkitgg/shadcn-tanstack-form"
import { useState } from "react"
import { Calendar } from "../components/Calendar"
import { Panel } from "../components/Panel"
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
    <form.AppForm>
      <Panel
        title={words.title}
        about={
          <form.Subscribe selector={({ values }) => values.dates}>
            {(dates) => {
              const picked = pickedOf(dates)
              return picked ? formatRange(picked.from, picked.to) : "Pick a date, or the first and last ones."
            }}
          </form.Subscribe>
        }
        size="narrow"
        onClose={onClose}
      >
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
            <SwitchField form={form} name="isOff" label={words.isOff} />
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
          <InputField
            form={form}
            name="note"
            label="Note"
            placeholder={words.note}
            hint="Optional. Only your team sees it."
            maxLength={100}
          />
          <form.Refusal error={writeError} />
          <DialogFooter>
            <Button variant="outline" className="panel-cancel" onClick={onClose}>
              Cancel
            </Button>
            <form.Subscribe selector={({ values }) => values.dates?.from === undefined}>
              {(isEmpty) => <form.Submit isDisabled={isEmpty}>{isEmpty ? "Pick a date first" : "Add"}</form.Submit>}
            </form.Subscribe>
          </DialogFooter>
        </form.Form>
      </Panel>
    </form.AppForm>
  )
}
