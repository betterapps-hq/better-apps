import { createFormHook } from "@tanstack/react-form"
import { Address, Choice } from "./fields"
import { fieldContext, formContext } from "./formContext"
import { Form, Refusal, Submit } from "./formParts"

/** A form with the app's own fields. Buildkit's fields take the form itself. */
export const { useAppForm, withForm } = createFormHook({
  fieldContext,
  formContext,
  fieldComponents: { Address, Choice },
  formComponents: { Form, Submit, Refusal }
})
