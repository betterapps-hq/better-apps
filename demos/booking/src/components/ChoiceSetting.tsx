import { useId } from "react"
import { Choice, type ChoiceItem } from "./Choice"

interface ChoiceSettingProps {
  title: string
  items: readonly ChoiceItem<string>[]
  value: string
  onChange: (value: string) => void
  isDisabled?: boolean
}

/** Something to pick from a list, with its name first. */
export function ChoiceSetting({ title, items, value, onChange, isDisabled }: ChoiceSettingProps) {
  const id = useId()
  return (
    <div className="setting">
      <label htmlFor={id}>{title}</label>
      <Choice
        id={id}
        className="setting-select"
        items={items}
        value={value}
        onChange={onChange}
        isDisabled={isDisabled}
      />
    </div>
  )
}
