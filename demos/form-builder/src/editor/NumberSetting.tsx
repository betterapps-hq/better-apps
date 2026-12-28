import { useState } from "react"
import { TextSetting } from "./TextSetting"

interface NumberSettingProps {
  label: string
  value: number | null
  onChange: (value: number | null) => void
}

/** A number, or nothing for no limit. */
export function NumberSetting({ label, value, onChange }: NumberSettingProps) {
  // What's typed isn't always a number yet, such as "-" or "1."
  const [typed, setTyped] = useState(value === null ? "" : String(value))
  return (
    <TextSetting
      isUnder
      label={label}
      value={typed}
      inputMode="decimal"
      placeholder="Any"
      onChange={(words) => {
        setTyped(words)
        const number = Number(words)
        onChange(words.trim() && Number.isFinite(number) ? number : null)
      }}
    />
  )
}
