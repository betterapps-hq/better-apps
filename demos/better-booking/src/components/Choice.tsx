import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@buildkitgg/shadcn"
import type { ReactNode } from "react"

export interface ChoiceItem<Value extends string> {
  value: Value
  label: string
}

interface ChoiceProps<Value extends string> {
  items: readonly ChoiceItem<Value>[]
  value: Value
  onChange: (value: Value) => void
  /** The accessible name, where no label points at `id`. */
  label?: string
  id?: string
  icon?: ReactNode
  className?: string
  isDisabled?: boolean | undefined
}

/** A list to pick one thing from. */
export function Choice<Value extends string>({
  items,
  value,
  onChange,
  label,
  id,
  icon,
  className,
  isDisabled
}: ChoiceProps<Value>) {
  return (
    <Select
      items={items}
      value={value}
      onValueChange={(next) => next !== null && onChange(next as Value)}
      disabled={isDisabled}
    >
      <SelectTrigger id={id} aria-label={label} className={className} style={className ? undefined : { width: "100%" }}>
        {icon}
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="start" alignItemWithTrigger={false}>
        {items.map((item) => (
          <SelectItem key={item.value} value={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
