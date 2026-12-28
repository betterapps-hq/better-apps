import { useState } from "react"
import { TextSetting } from "./TextSetting"

interface NumberSettingProps {
  label: string
  value: number | null
  onChange: (value: number | null) => void
}

function readNumber(words: string): number | null {
  const number = Number(words)
  return words.trim() && Number.isFinite(number) ? number : null
}

/** A number, or nothing for no limit. */
export function NumberSetting({ label, value, onChange }: NumberSettingProps) {
  // What's typed isn't always a number yet, such as "-" or "1."
  const [typed, setTyped] = useState("")
  // Someone else can change it too, such as whoever drops the changes.
  const shown = readNumber(typed) === value ? typed : String(value ?? "")
  return (
    <TextSetting
      isUnder
      label={label}
      value={shown}
      inputMode="decimal"
      placeholder="Any"
      onChange={(words) => {
        setTyped(words)
        onChange(readNumber(words))
      }}
    />
  )
}
