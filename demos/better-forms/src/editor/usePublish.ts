import { useNavigate, useRouter } from "@tanstack/react-router"
import { dropDraft, publish } from "../forms/forms.functions"
import { whyNotPublish } from "../forms/whyNotPublish"
import { useAction } from "../lib/useAction"
import { useRefusal } from "../lib/useRefusal"
import { useFormDraft } from "./useFormDraft"

/** Shows people what the team changed, or goes back to what they see. */
export function usePublish() {
  const { form, draft, save, setMissing } = useFormDraft()
  const { id: formId, published } = form
  const router = useRouter()
  const navigate = useNavigate()
  const { isPending, writeError, run } = useAction()
  useRefusal(writeError)

  /** Whether nothing is missing. If something is, the editor goes to it. */
  async function checkReady(): Promise<boolean> {
    const missing = whyNotPublish(draft)
    setMissing(missing)
    if (missing) {
      await navigate({ to: "/forms/$formId/questions", params: { formId } })
    }
    return !missing
  }

  async function publishNow(): Promise<boolean> {
    if (!(await checkReady()) || !(await save())) {
      return false
    }
    const isDone = await run(
      () => publish({ data: { formId } }),
      published ? "Published. People see it now." : undefined
    )
    if (isDone) {
      await router.invalidate({ sync: true })
      if (!published) {
        await navigate({ to: "/forms/$formId/share", params: { formId }, search: { isNew: true } })
      }
    }
    return isDone
  }

  async function drop(): Promise<boolean> {
    const isDone = (await save()) && (await run(() => dropDraft({ data: { formId } }), "Your changes are gone"))
    if (isDone) {
      await router.invalidate({ sync: true })
    }
    return isDone
  }

  return { isPending, checkReady, publishNow, drop }
}
