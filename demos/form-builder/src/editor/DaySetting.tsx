import { ControlledDatePicker } from "@buildkitgg/shadcn-form-controls"
import { format, parseISO } from "date-fns"
import { useId } from "react"
import { CalendarBox } from "../components/CalendarBox"

interface DaySettingProps {
  label: string
  value: string | null
  onChange: (value: string | null) => void
}

/** A day, or nothing for no limit. Picking the same day again takes it away. */
export function DaySetting({ label, value, onChange }: DaySettingProps) {
  const id = useId()
  return (
    <div className="setting is-under">
      <span id={id} className="setting-label">
        {label}
      </span>
      <ControlledDatePicker
        name={label}
        aria-labelledby={id}
        className="date-button"
        value={value ? parseISO(value) : null}
        placeholder="Any day"
        calendarProps={{ components: { Root: CalendarBox } }}
        formatDate={(day) => format(day, "MMMM d, yyyy")}
        onChange={(day) => onChange(day && format(day, "yyyy-MM-dd"))}
      />
    </div>
  )
}
