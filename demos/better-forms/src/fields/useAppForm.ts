import { createFormHook } from "@tanstack/react-form"
import { fieldContext, formContext } from "./formContext"
import { Form, Refusal, Submit } from "./formParts"
import { PasswordField } from "./PasswordField"

/** A form with the app's own parts. Buildkit's fields take the form itself. */
export const { useAppForm } = createFormHook({
  fieldContext,
  formContext,
  fieldComponents: { PasswordField },
  formComponents: { Form, Submit, Refusal }
})
