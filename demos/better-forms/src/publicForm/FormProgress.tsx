import { useStore } from "@tanstack/react-form"
import { countAnswered } from "../answers/formValues"
import type { Question } from "../questions/question"
import type { AnswerForm } from "./useAnswerForm"

interface FormProgressProps {
  name: string
  questions: readonly Question[]
  form: AnswerForm
}

/** How many questions are answered, over the form on a phone. */
export function FormProgress({ name, questions, form }: FormProgressProps) {
  const { answered, all } = countAnswered(
    questions,
    useStore(form.store, ({ values }) => values)
  )
  return (
    <div className="form-progress only-narrow">
      <div className="form-progress-words">
        <strong className="one-line">{name || "Give your form a name"}</strong>
        <span>
          {answered} of {all} answered
        </span>
      </div>
      <div className="form-progress-bar">
        <span style={{ width: `${(answered / Math.max(all, 1)) * 100}%` }} />
      </div>
    </div>
  )
}
