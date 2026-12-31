import { Switch } from "@buildkitgg/shadcn"
import { useId } from "react"

interface SwitchLineProps {
  label: string
  isOn: boolean
  onChange: (isOn: boolean) => void
}

/** Something to turn on or off, with its words next to it. */
export function SwitchLine({ label, isOn, onChange }: SwitchLineProps) {
  const id = useId()
  return (
    <label htmlFor={id} className="switch-line">
      <Switch id={id} checked={isOn} onCheckedChange={onChange} />
      {label}
    </label>
  )
}
