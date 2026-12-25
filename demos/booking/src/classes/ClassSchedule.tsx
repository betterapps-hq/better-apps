import { Button, Calendar, Field, FieldLabel, ToggleGroup, ToggleGroupItem } from "@buildkitgg/shadcn"
import { CalendarIcon, CalendarXIcon, Clock3Icon } from "lucide-react"
import { useId, type ReactNode } from "react"
import { ChoiceField } from "../components/ChoiceField"
import { PickerField } from "../components/PickerField"
import { formatRange, formatTimes, monthName, weekdayNames, weekdays } from "../lib/dates"
import type { Weekday } from "../scheduling/types"
import { fromCalendarDate, toCalendarDate } from "../times/calendarDates"
import { endAfter, startChoices, timeChoices } from "../times/timeChoices"
import type { ClassDraft } from "./classForm"

interface ClassScheduleProps {
  draft: ClassDraft
  onChange: (change: Partial<ClassDraft>) => void
  /** The field beside the dates to skip. */
  children: ReactNode
}

const fullDate = (date: string) => `${monthName(date)} ${Number(date.slice(8))}, ${date.slice(0, 4)}`

/** When a new class repeats: its days, times, last date and dates to leave out. */
export function ClassSchedule({ draft, onChange, children }: ClassScheduleProps) {
  const { days, startsAt, endsAt, from, until, skip } = draft
  const id = useId()
  return (
    <>
      <Field>
        <FieldLabel id={id}>Repeats on</FieldLabel>
        <ToggleGroup
          aria-labelledby={id}
          className="class-days"
          variant="outline"
          multiple
          value={days}
          onValueChange={(next) => onChange({ days: weekdays.filter((day) => (next as Weekday[]).includes(day)) })}
        >
          {weekdays.map((day) => (
            <ToggleGroupItem key={day} value={day} aria-label={weekdayNames[day]}>
              {weekdayNames[day].slice(0, 3)}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </Field>
      <div className="field-pair">
        <PickerField label="Time" icon={<Clock3Icon />} value={formatTimes(startsAt, endsAt)}>
          <div className="stack gap-4">
            <ChoiceField
              label="Starts"
              items={startChoices()}
              value={startsAt}
              onChange={(next) => onChange({ startsAt: next, endsAt: endsAt > next ? endsAt : endAfter(next) })}
            />
            <ChoiceField
              label="Ends"
              items={timeChoices({ after: startsAt })}
              value={endsAt}
              onChange={(next) => onChange({ endsAt: next })}
            />
          </div>
        </PickerField>
        <PickerField label="Until" icon={<CalendarIcon />} value={fullDate(until)}>
          <Calendar
            className="month-calendar"
            mode="single"
            required
            defaultMonth={toCalendarDate(until)}
            startMonth={toCalendarDate(from)}
            disabled={{ before: toCalendarDate(from) }}
            selected={toCalendarDate(until)}
            onSelect={(next) => onChange({ until: fromCalendarDate(next) })}
          />
        </PickerField>
      </div>
      <div className="field-pair">
        <PickerField
          label="Skip"
          icon={<CalendarXIcon />}
          value={skip ? formatRange(skip.from, skip.to) : "No dates"}
          isEmpty={!skip}
        >
          <div className="stack gap-3">
            <Calendar
              className="month-calendar"
              mode="range"
              defaultMonth={toCalendarDate(skip?.from ?? from)}
              startMonth={toCalendarDate(from)}
              disabled={{ before: toCalendarDate(from) }}
              selected={skip ? { from: toCalendarDate(skip.from), to: toCalendarDate(skip.to) } : undefined}
              onSelect={(next) =>
                onChange({
                  skip: next?.from
                    ? { from: fromCalendarDate(next.from), to: fromCalendarDate(next.to ?? next.from) }
                    : null
                })
              }
            />
            <Button variant="outline" size="sm" disabled={!skip} onClick={() => onChange({ skip: null })}>
              Skip no dates
            </Button>
          </div>
        </PickerField>
        {children}
      </div>
    </>
  )
}
