// The app's own fields, for what Buildkit's don't have. Each is filled in by the form around it.
import type { ComponentProps } from "react"
import { AddressField } from "../components/AddressField"
import { ChoiceField } from "../components/ChoiceField"
import { useFieldContext } from "./formContext"

/** What the form gives a field, so nobody else has to. */
type Filled = "value" | "onChange"

export function Address({ error, ...props }: Omit<ComponentProps<typeof AddressField>, Filled>) {
  const { state, handleChange, handleBlur } = useFieldContext<string>()
  const [wrong] = state.meta.isTouched ? state.meta.errors : []
  return (
    <AddressField
      {...props}
      value={state.value}
      onChange={handleChange}
      onBlur={handleBlur}
      error={wrong ? String(wrong) : error}
    />
  )
}

export function Choice(props: Omit<ComponentProps<typeof ChoiceField>, Filled>) {
  const { state, handleChange } = useFieldContext<string>()
  return <ChoiceField {...props} value={state.value} onChange={handleChange} />
}
