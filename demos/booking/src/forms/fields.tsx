// The app's fields, each filled in by the form around it.
import type { ComponentProps } from "react"
import { AddressField } from "../components/AddressField"
import { ChoiceField } from "../components/ChoiceField"
import { ChoiceSetting } from "../components/ChoiceSetting"
import { PlaceField } from "../components/PlaceField"
import { SwitchSetting } from "../components/SwitchSetting"
import { TextField } from "../components/TextField"
import { useFieldContext } from "./formContext"

/** What the form gives a field, so nobody else has to. */
type Filled = "value" | "onChange" | "isOn"

export function Text(props: Omit<ComponentProps<typeof TextField>, Filled>) {
  const { state, handleChange } = useFieldContext<string>()
  return <TextField {...props} value={state.value} onChange={handleChange} />
}

export function Address(props: Omit<ComponentProps<typeof AddressField>, Filled>) {
  const { state, handleChange } = useFieldContext<string>()
  return <AddressField {...props} value={state.value} onChange={handleChange} />
}

export function Choice(props: Omit<ComponentProps<typeof ChoiceField>, Filled>) {
  const { state, handleChange } = useFieldContext<string>()
  return <ChoiceField {...props} value={state.value} onChange={handleChange} />
}

export function Setting(props: Omit<ComponentProps<typeof ChoiceSetting>, Filled>) {
  const { state, handleChange } = useFieldContext<string>()
  return <ChoiceSetting {...props} value={state.value} onChange={handleChange} />
}

export function Place(props: Omit<ComponentProps<typeof PlaceField>, Filled>) {
  const { state, handleChange } = useFieldContext<string>()
  return <PlaceField {...props} value={state.value} onChange={handleChange} />
}

export function OnOff(props: Omit<ComponentProps<typeof SwitchSetting>, Filled>) {
  const { state, handleChange } = useFieldContext<boolean>()
  return <SwitchSetting {...props} isOn={state.value} onChange={handleChange} />
}
