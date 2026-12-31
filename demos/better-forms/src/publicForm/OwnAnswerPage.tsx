import { useRouter } from "@tanstack/react-router"
import { useState } from "react"
import type { PublicForm } from "../server/publicForm.server"
import type { OwnAnswer } from "../server/responses.server"
import { ChangeSheet } from "./ChangeSheet"
import { OwnAnswerDone } from "./OwnAnswerDone"

interface OwnAnswerPageProps {
  form: PublicForm
  answer: OwnAnswer
}

/** Someone's own answer, opened with their private link. It starts ready to change. */
export function OwnAnswerPage({ form, answer }: OwnAnswerPageProps) {
  const router = useRouter()
  const [state, setState] = useState<"changing" | "saved" | "same">("changing")

  async function finish(isSaved: boolean) {
    // The page shows what the server has now, also when the form closed in the meantime.
    await router.invalidate({ sync: true })
    setState(isSaved ? "saved" : "changing")
  }

  if (answer.canChange && state === "changing") {
    return (
      <ChangeSheet
        form={form}
        answer={answer}
        onSaved={() => finish(true)}
        onClosed={() => finish(false)}
        onLeave={() => setState("same")}
      />
    )
  }
  return <OwnAnswerDone form={form} answer={answer} isSaved={state === "saved"} onChange={() => setState("changing")} />
}
