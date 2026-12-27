import { createFormHook } from "@tanstack/react-form"
import { Address, Choice, OnOff, Setting, Text } from "./fields"
import { fieldContext, formContext } from "./formContext"
import { Form, Refusal, Submit } from "./formParts"

/** A form with the app's own fields. */
export const { useAppForm, withForm, withFieldGroup } = createFormHook({
  fieldContext,
  formContext,
  fieldComponents: { Text, Address, Choice, Setting, OnOff },
  formComponents: { Form, Submit, Refusal }
})
