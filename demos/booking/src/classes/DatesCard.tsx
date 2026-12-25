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
import { format, max } from "date-fns"
import { CalendarIcon } from "lucide-react"
import { useId, useState } from "react"
import { PickerField } from "../components/PickerField"
import { lengthChoices } from "../eventTypes/limitChoices"
import { withForm } from "../forms/useAppForm"
import { weekdayName, weekdayOf, weekdays } from "../lib/weekdays"
import { startChoices } from "../times/timeChoices"
import { timeZoneName } from "../timeZones/TimeZoneField"
import { valuesOf } from "./classForm"

const fullDate = (day: Date) => format(day, "MMMM d, yyyy")

/** When a new class starts, which days it repeats on, and when it ends. */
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
          <div className="field-pair">
            <form.AppField name="startsAt">
              {({ Choice }) => <Choice label="Starts" items={startChoices} />}
            </form.AppField>
            <form.AppField name="durationMinutes">
              {({ Choice, state }) => <Choice label="Length" items={lengthChoices(Number(state.value))} />}
            </form.AppField>
          </div>
        </CardContent>
      </Card>
    )
  }
})
