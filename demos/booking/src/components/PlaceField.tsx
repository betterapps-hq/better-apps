import { useState } from "react"
import { ChoiceField } from "./ChoiceField"
import { TextField } from "./TextField"

interface PlaceFieldProps {
  /** Places the organization uses already. */
  places: readonly string[]
  value: string
  onChange: (value: string) => void
  isDisabled?: boolean
}

const other = "\u0000other"

/** Where something takes place: one of the usual places, or another one to type. */
export function PlaceField({ places, value, onChange, isDisabled }: PlaceFieldProps) {
  const [isTyping, setTyping] = useState(false)
  if (isTyping) {
    // oxlint-disable-next-line jsx-a11y/no-autofocus -- It takes the place of the list that had focus.
    return <TextField label="Where" autoFocus required maxLength={120} value={value} onChange={onChange} />
  }
  const items = [...new Set([value, ...places].filter(Boolean))].map((place) => ({ value: place, label: place }))
  return (
    <ChoiceField
      label="Where"
      items={[...items, { value: other, label: "Somewhere else" }]}
      value={value}
      onChange={(next) => {
        setTyping(next === other)
        onChange(next === other ? "" : next)
      }}
      isDisabled={isDisabled}
    />
  )
}
