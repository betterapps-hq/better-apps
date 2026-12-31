import { use } from "react"
import { FormDraftContext, type FormDraft } from "./formDraftContext"

/** The form someone has open, with what they're changing about it. */
export function useFormDraft(): FormDraft {
  const value = use(FormDraftContext)
  if (!value) {
    throw new Error("useFormDraft needs a FormDraftProvider around it")
  }
  return value
}
