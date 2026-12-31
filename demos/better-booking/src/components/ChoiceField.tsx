import { FormField } from "@buildkitgg/shadcn-form-controls"
import type { ReactNode } from "react"
import { Choice, type ChoiceItem } from "./Choice"

interface ChoiceFieldProps {
  label: string
  items: readonly ChoiceItem<string>[]
  value: string
  onChange: (value: string) => void
  /** Whether the list is beside its label, as in a list of settings. It's below otherwise. */
  orientation?: "horizontal" | "vertical"
  icon?: ReactNode
  isDisabled?: boolean
}

/** A list to pick one thing from, with its label. */
export function ChoiceField({ label, orientation = "vertical", ...choice }: ChoiceFieldProps) {
  return (
    <FormField label={label} orientation={orientation}>
      {({ id }) => (
        <Choice id={id} className={orientation === "horizontal" ? "setting-select" : undefined} {...choice} />
      )}
    </FormField>
  )
}
