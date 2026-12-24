import { Field, FieldLabel } from "@buildkitgg/shadcn"
import { useId, type ReactNode } from "react"
import { Choice, type ChoiceItem } from "./Choice"

interface ChoiceFieldProps {
  label: string
  items: readonly ChoiceItem<string>[]
  value: string
  onChange: (value: string) => void
  icon?: ReactNode
  isDisabled?: boolean
}

/** A list to pick one thing from, with its label. */
export function ChoiceField({ label, ...choice }: ChoiceFieldProps) {
  const id = useId()
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Choice id={id} {...choice} />
    </Field>
  )
}
