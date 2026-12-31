import type { AnswerValues } from "../answers/answerValues"
import { toFormValues, type FormValues } from "../answers/formValues"
import { useAppForm } from "../fields/useAppForm"
import type { Question } from "../questions/question"

interface AnswerFormOptions {
  questions: readonly Question[]
  /** What someone answered before. */
  answers?: AnswerValues | undefined
  onSend?: (values: FormValues) => Promise<void>
  /** Runs when something has to be fixed before it can be sent. */
  onInvalid?: () => void
}

/** The first question with a mistake in it, on whichever form is on the page. */
export const firstProblem = () =>
  document.querySelector<HTMLElement>('.form-sheet [data-slot="field"][data-invalid="true"]')

/** Goes to the first question that needs fixing. */
export function goToFirstProblem(): void {
  firstProblem()
    ?.querySelector<HTMLElement>("input:not([type=file]), textarea, button, [role=radio], [role=checkbox]")
    ?.focus()
}

/** A form's answers while someone gives them. */
export function useAnswerForm({ questions, answers, onSend, onInvalid }: AnswerFormOptions) {
  return useAppForm({
    defaultValues: toFormValues(questions, answers),
    onSubmit: ({ value }) => onSend?.(value),
    // Buildkit's fields take the focus by themselves, but don't know about the ones that are made here.
    onSubmitInvalid: () => {
      onInvalid?.()
      setTimeout(goToFirstProblem, 30)
    }
  })
}

export type AnswerForm = ReturnType<typeof useAnswerForm>
