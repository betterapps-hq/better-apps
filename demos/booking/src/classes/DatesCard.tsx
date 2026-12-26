import {
  Calendar,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  Field,
  FieldDescription,
  FieldLabel,
  ToggleGroup,
  ToggleGroupItem
} from "@buildkitgg/shadcn"
import { compareAsc, format, max } from "date-fns"
import { CalendarIcon, CalendarOffIcon } from "lucide-react"
import { useId, useState } from "react"
import { PickerField } from "../components/PickerField"
import { lengthChoices } from "../eventTypes/limitChoices"
import { withForm } from "../forms/useAppForm"
import { weekdayName, weekdayOf, weekdays } from "../lib/weekdays"
import { count, joinNames } from "../lib/words"
import { startChoices } from "../times/timeChoices"
import { timeZoneName } from "../timeZones/TimeZoneField"
import { canSkip, valuesOf } from "./classForm"
import { NewDates } from "./NewDates"

const fullDate = (day: Date) => format(day, "MMMM d, yyyy")

/** Days in a few words, such as "Feb 16 and Feb 18", or "5 days". */
function describeDays(days: readonly Date[]): string {
  if (days.length > 3) {
    return count(days.length, "day")
  }
  return joinNames(days.toSorted(compareAsc).map((day) => format(day, "MMM d"))) || "None"
}

/** When a new class starts, which days it repeats on, which it skips, and when it ends. */
export const DatesCard = withForm({
  defaultValues: valuesOf(null, ""),
  props: { timeZone: "" },
  render: function DatesCard({ form, timeZone }) {
    const id = useId()
    const [today] = useState(() => new Date())
    return (
      <Card>
        <CardHeader>
          <h2>Dates</h2>
          <CardDescription>In {timeZoneName(timeZone)} time</CardDescription>
        </CardHeader>
        <CardContent className="stack gap-6">
          <div className="field-pair">
            <form.Field name="first">
              {({ state: { value }, handleChange }) => (
                <PickerField label="First date" icon={<CalendarIcon />} value={fullDate(value)}>
                  <Calendar
                    className="month-calendar"
                    mode="single"
                    required
                    defaultMonth={value}
                    startMonth={today}
                    disabled={{ before: today }}
                    selected={value}
                    onSelect={(next) => {
                      handleChange(next)
                      form.setFieldValue("last", (last) => max([last, next]))
                    }}
                  />
                </PickerField>
              )}
            </form.Field>
            <form.Subscribe selector={({ values }) => values.first}>
              {(first) => (
                <form.Field name="last">
                  {({ state: { value }, handleChange }) => (
                    <PickerField label="Until" icon={<CalendarIcon />} value={fullDate(value)}>
                      <Calendar
                        className="month-calendar"
                        mode="single"
                        required
                        defaultMonth={value}
                        startMonth={first}
                        disabled={{ before: first }}
                        selected={value}
                        onSelect={handleChange}
                      />
                    </PickerField>
                  )}
                </form.Field>
              )}
            </form.Subscribe>
          </div>
          <form.Subscribe selector={({ values }) => weekdayOf(values.first)}>
            {(firstDay) => (
              <form.Field name="otherDays">
                {({ state: { value }, handleChange }) => (
                  <Field>
                    <FieldLabel id={id}>Every week on</FieldLabel>
                    <ToggleGroup
                      aria-labelledby={id}
                      aria-describedby={`${id}-hint`}
                      className="class-days"
                      variant="outline"
                      multiple
                      value={[firstDay, ...value]}
                      onValueChange={(next) =>
                        handleChange(weekdays.filter((day) => day !== firstDay && next.includes(day)))
                      }
                    >
                      {weekdays.map((day) => (
                        <ToggleGroupItem
                          key={day}
                          value={day}
                          aria-label={weekdayName(day)}
                          disabled={day === firstDay}
                        >
                          {weekdayName(day).slice(0, 3)}
                        </ToggleGroupItem>
                      ))}
                    </ToggleGroup>
                    <FieldDescription id={`${id}-hint`}>
                      The first date is on a {weekdayName(firstDay)}, so that one’s always on.
                    </FieldDescription>
                  </Field>
                )}
              </form.Field>
            )}
          </form.Subscribe>
          <form.Subscribe selector={({ values: { first, last, otherDays } }) => ({ first, last, otherDays })}>
            {(days) => (
              <form.Field name="daysOff">
                {({ state: { value }, handleChange }) => {
                  const skipped = value.filter((day) => canSkip(day, days))
                  return (
                    <PickerField label="Days off" icon={<CalendarOffIcon />} value={describeDays(skipped)}>
                      <Calendar
                        className="month-calendar"
                        mode="multiple"
                        defaultMonth={skipped[0] ?? days.first}
                        startMonth={days.first}
                        endMonth={days.last}
                        disabled={(day) => !canSkip(day, days)}
                        selected={skipped}
                        onSelect={(next) => handleChange(next ?? [])}
                      />
                    </PickerField>
                  )
                }}
              </form.Field>
            )}
          </form.Subscribe>
          <div className="field-pair">
            <form.AppField name="startsAt">
              {({ Choice }) => <Choice label="Starts" items={startChoices} />}
            </form.AppField>
            <form.AppField name="durationMinutes">
              {({ Choice, state }) => <Choice label="Length" items={lengthChoices(Number(state.value))} />}
            </form.AppField>
          </div>
          <form.Subscribe selector={({ values }) => values}>
            {(values) => <NewDates values={values} timeZone={timeZone} />}
          </form.Subscribe>
        </CardContent>
      </Card>
    )
  }
})
