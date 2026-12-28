import { toast } from "@buildkitgg/shadcn"
import { mostQuestions } from "../forms/formContent"
import { focusSoon } from "../lib/focusSoon"
import type { Question } from "../questions/question"
import { addId, rowId } from "./ids"
import { useFormDraft } from "./useFormDraft"

/** Deletes a question, and lets whoever did it take that back for a while. */
export function useDeleteQuestion() {
  const { draft, change } = useFormDraft()

  return (question: Question) => {
    const at = draft.questions.findIndex(({ id }) => id === question.id)
    const next = draft.questions[at + 1] ?? draft.questions[at - 1]
    change((before) => ({ ...before, questions: before.questions.filter(({ id }) => id !== question.id) }))
    focusSoon(next ? rowId(next.id) : addId)
    const toastId = toast.add({
      title: question.title ? `“${question.title}” is deleted` : "The question is deleted",
      timeout: 10_000,
      actionProps: {
        children: "Undo",
        onClick: () => {
          toast.close(toastId)
          // Another one may have taken its place, and the form says when it's full.
          change((before) =>
            before.questions.length < mostQuestions
              ? { ...before, questions: before.questions.toSpliced(at, 0, question) }
              : before
          )
          focusSoon(rowId(question.id))
        }
      }
    })
  }
}
