import { Switch } from "@buildkitgg/shadcn"
import { useRouter } from "@tanstack/react-router"
import { useId, useState } from "react"
import { takeAnswers } from "../forms/forms.functions"
import { useAction } from "../lib/useAction"
import { useDates } from "../lib/useDates"
import { useNow } from "../lib/useNow"
import { useRefusal } from "../lib/useRefusal"
import type { FormDetails } from "../server/forms.server"
import { CloseFormDialog } from "./CloseFormDialog"

interface TakingAnswersProps {
  form: Pick<FormDetails, "id" | "status" | "answers" | "closedAt" | "closedWords">
  name: string
}

/** Opens and closes the form. */
export function TakingAnswers({ form, name }: TakingAnswersProps) {
  const { id: formId, status, closedAt, closedWords } = form
  const id = useId()
  const router = useRouter()
  const dates = useDates()
  const now = useNow()
  const [isAsking, setAsking] = useState(false)
  const { isPending, writeError, run } = useAction()
  useRefusal(writeError)
  const isOpen = status === "open"

  async function open() {
    if (await run(() => takeAnswers({ data: { formId } }), "The form is open again")) {
      await router.invalidate({ sync: true })
    }
  }

  return (
    <section className="card taking-answers" aria-labelledby={`${id}-title`}>
      <Switch
        checked={isOpen}
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-about`}
        aria-disabled={isPending}
        onCheckedChange={(isOpening) => (isOpening ? void open() : setAsking(true))}
      />
      <div className="grow">
        <h2 id={`${id}-title`} className="taking-title">
          {isOpen ? "Taking answers" : "Not taking answers"}
        </h2>
        <p id={`${id}-about`} className="muted small">
          {isOpen || !closedAt
            ? "Close the form when you’re full. Its links keep working, and people see that it’s closed."
            : `Closed ${dates.ago(closedAt, now)}. People see “${closedWords}”`}
        </p>
      </div>
      {!isOpen && (
        <button
          type="button"
          className="text-link"
          aria-label="Change the words on the closed form"
          onClick={() => setAsking(true)}
        >
          Change the words
        </button>
      )}
      {isAsking && (
        <CloseFormDialog
          form={{ ...form, name }}
          {...(isOpen ? {} : { closedWords })}
          onClose={() => setAsking(false)}
        />
      )}
    </section>
  )
}
