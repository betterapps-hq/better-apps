import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@buildkitgg/shadcn"
import { FormField } from "@buildkitgg/shadcn-form-controls"
import { CircleCheckIcon } from "lucide-react"
import type { ComponentProps, ReactNode } from "react"

interface AddressFieldProps extends Omit<ComponentProps<typeof InputGroupInput>, "onChange" | "value" | "id"> {
  label: string
  value: string
  onChange: (value: string) => void
  /** The parts of the address that are given. */
  before?: string
  after?: string
  hint?: ReactNode
  /** Whether nobody else has it, which a check shows. */
  isFree?: boolean
  /** Why it can't be used. */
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
  isFree = false,
  error,
  ...input
}: AddressFieldProps) {
  return (
    <FormField label={label} hint={hint} error={error}>
      {(control) => (
        <InputGroup className="address-field">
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
            size={Math.max(value.length, 1)}
            onChange={(event) => onChange(event.target.value)}
            {...input}
            {...control}
          />
          {after && (
            <InputGroupAddon align="inline-end" className="address-after">
              <InputGroupText>{after}</InputGroupText>
            </InputGroupAddon>
          )}
          {isFree && <CircleCheckIcon className="icon address-free" aria-label="It’s free to take" />}
        </InputGroup>
      )}
    </FormField>
  )
}
