import { Field, FieldContent, FieldDescription, FieldLabel, FieldTitle, RadioGroupItem } from "@buildkitgg/shadcn"
import { useId } from "react"

interface ChoiceCardProps {
  value: string
  title: string
  /** What choosing it means. */
  hint: string
}

/** A radio button in a card of its own, inside a radio group, for a choice that needs explaining. */
export function ChoiceCard({ value, title, hint }: ChoiceCardProps) {
  const id = useId()
  return (
    <FieldLabel htmlFor={id} className="choice-card">
      <Field orientation="horizontal">
        <RadioGroupItem id={id} value={value} aria-labelledby={`${id}-title`} aria-describedby={`${id}-hint`} />
        <FieldContent>
          <FieldTitle id={`${id}-title`}>{title}</FieldTitle>
          <FieldDescription id={`${id}-hint`}>{hint}</FieldDescription>
        </FieldContent>
      </Field>
    </FieldLabel>
  )
}
