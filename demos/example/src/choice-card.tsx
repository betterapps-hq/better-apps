import { Field, FieldContent, FieldDescription, FieldLabel, FieldTitle, RadioGroupItem } from "@buildkitgg/shadcn"
import { useId, type ReactNode } from "react"

interface ChoiceCardProps {
  value: string
  title: string
  /** What choosing it means. */
  hint?: string
  logo?: ReactNode
}

/** A radio button in a card of its own, inside a radio group, for a choice that needs explaining or has a logo. */
export function ChoiceCard({ value, title, hint, logo }: ChoiceCardProps) {
  const id = useId()
  return (
    <FieldLabel htmlFor={id} className="choice-card">
      <Field orientation="horizontal">
        <RadioGroupItem id={id} value={value} aria-labelledby={`${id}-title`} aria-describedby={hint && `${id}-hint`} />
        <FieldContent>
          <FieldTitle id={`${id}-title`}>
            {logo}
            {title}
          </FieldTitle>
          {hint && <FieldDescription id={`${id}-hint`}>{hint}</FieldDescription>}
        </FieldContent>
      </Field>
    </FieldLabel>
  )
}
