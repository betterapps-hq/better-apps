import { Field, FieldDescription, FieldLabel, Input } from "@buildkitgg/shadcn"
import { useId, type ComponentProps } from "react"

interface TextFieldProps extends Omit<ComponentProps<typeof Input>, "onChange" | "value" | "id"> {
  label: string
  value: string
  onChange: (value: string) => void
  hint?: string
}

/** A line of text to fill in, with its label. */
export function TextField({ label, value, onChange, hint, ...input }: TextFieldProps) {
  const id = useId()
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-describedby={hint ? `${id}-hint` : undefined}
        {...input}
      />
      {hint && <FieldDescription id={`${id}-hint`}>{hint}</FieldDescription>}
    </Field>
  )
}
