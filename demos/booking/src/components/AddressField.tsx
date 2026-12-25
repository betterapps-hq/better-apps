import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText
} from "@buildkitgg/shadcn"
import { useId, type ComponentProps } from "react"

interface AddressFieldProps extends Omit<ComponentProps<typeof InputGroupInput>, "onChange" | "value" | "id"> {
  label: string
  value: string
  onChange: (value: string) => void
  /** The parts of the address that are given. */
  before?: string
  after?: string
  hint?: string
  /** Why it wasn't taken. */
  error?: string | undefined
}

/** A part of an address on the web to fill in, next to the parts that are given. */
export function AddressField({ label, value, onChange, before, after, hint, error, ...input }: AddressFieldProps) {
  const id = useId()
  return (
    <Field data-invalid={error ? true : undefined}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <InputGroup>
        {before && (
          <InputGroupAddon>
            <InputGroupText>{before}</InputGroupText>
          </InputGroupAddon>
        )}
        <InputGroupInput
          id={id}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error || hint ? `${id}-about` : undefined}
          {...input}
        />
        {after && (
          <InputGroupAddon align="inline-end">
            <InputGroupText>{after}</InputGroupText>
          </InputGroupAddon>
        )}
      </InputGroup>
      {error ? (
        <FieldError id={`${id}-about`} role="alert">
          {error}
        </FieldError>
      ) : (
        hint && <FieldDescription id={`${id}-about`}>{hint}</FieldDescription>
      )}
    </Field>
  )
}
