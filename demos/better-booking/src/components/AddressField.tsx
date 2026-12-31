import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@buildkitgg/shadcn"
import { FormField } from "@buildkitgg/shadcn-form-controls"
import type { ComponentProps } from "react"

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
export function AddressField({
  label,
  value,
  onChange,
  before,
  after,
  hint,
  error,
  required = false,
  ...input
}: AddressFieldProps) {
  return (
    <FormField label={label} hint={hint} error={error} required={required}>
      {(control) => (
        <InputGroup>
          {before && (
            <InputGroupAddon>
              <InputGroupText>{before}</InputGroupText>
            </InputGroupAddon>
          )}
          <InputGroupInput
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            {...input}
            {...control}
          />
          {after && (
            <InputGroupAddon align="inline-end">
              <InputGroupText>{after}</InputGroupText>
            </InputGroupAddon>
          )}
        </InputGroup>
      )}
    </FormField>
  )
}
