import { createFormHook } from "@tanstack/react-form"
import { Address, Choice, OnOff, Place, Setting, Text } from "./fields"
import { fieldContext, formContext } from "./formContext"
import { Form, Refusal, Submit } from "./formParts"

/** A form with the app's own fields. */
export const { useAppForm, withForm } = createFormHook({
  fieldContext,
  formContext,
  fieldComponents: { Text, Address, Choice, Setting, Place, OnOff },
  formComponents: { Form, Submit, Refusal }
})
