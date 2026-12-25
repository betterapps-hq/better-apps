import { Input } from "@buildkitgg/shadcn"
import { useState, type ChangeEvent, type FocusEvent } from "react"
import { formatTime } from "../lib/dates"
import { parseTime } from "../lib/parseTime"

interface TimeFieldProps {
  /** Such as "Monday, starts". */
  label: string
  /** `HH:MM`. */
  value: string
  onChange: (value: string) => void
  /** Runs when someone empties it. */
  onClear?: () => void
  isDisabled?: boolean
}

/** A time to type the way people write it. A form it's in can't be sent while it isn't a time. */
export function TimeField({ label, value, onChange, onClear, isDisabled }: TimeFieldProps) {
  const [draft, setDraft] = useState<string | null>(null)

  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    const { target } = event
    setDraft(target.value)
    target.setCustomValidity(parseTime(target.value) ? "" : "Write a time, such as 9:00 AM.")
  }

  function handleBlur({ target }: FocusEvent<HTMLInputElement>) {
    if (draft === null) {
      return
    }
    const time = parseTime(draft)
    if (time) {
      onChange(time)
      setDraft(null)
    } else if (!draft.trim()) {
      target.setCustomValidity("")
      setDraft(null)
      onClear?.()
    }
  }

  return (
    <Input
      className="time-field"
      aria-label={label}
      aria-invalid={(draft !== null && draft.trim() !== "" && !parseTime(draft)) || undefined}
      value={draft ?? formatTime(value)}
      onChange={handleChange}
      onBlur={handleBlur}
      disabled={isDisabled}
      autoComplete="off"
    />
  )
}
