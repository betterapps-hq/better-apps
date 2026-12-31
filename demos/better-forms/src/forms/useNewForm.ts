import { useNavigate } from "@tanstack/react-router"
import { useState } from "react"
import { useAction } from "../lib/useAction"
import { useRefusal } from "../lib/useRefusal"
import type { FormContent } from "./formContent"
import { copyForm, makeForm } from "./forms.functions"
import { templates } from "./templates"

/** The templates to start from, and what makes a form from one or from another form, and opens it. */
export function useNewForm() {
  const navigate = useNavigate()
  const { isPending, writeError, run } = useAction()
  useRefusal(writeError)
  const [made] = useState(() => templates.map(({ make, ...template }) => ({ ...template, content: make() })))

  const open = (formId: string) => navigate({ to: "/forms/$formId/questions", params: { formId } })

  return {
    templates: made,
    isPending,
    start: (content: FormContent) => run(async () => open(await makeForm({ data: content }))),
    duplicate: (formId: string) => run(async () => open(await copyForm({ data: { formId } })))
  }
}
