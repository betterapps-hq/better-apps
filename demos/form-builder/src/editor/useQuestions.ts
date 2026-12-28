import { mostQuestions } from "../forms/formContent"
import { copyQuestion } from "../questions/copyQuestion"
import { guessKind } from "../questions/guessKind"
import { newQuestion, withKind, type Question, type QuestionKind } from "../questions/question"
import { useFormDraft } from "./useFormDraft"

/** A new question with the kind its words sound like. */
export const askedAs = (title: string): Question => newQuestion({ title, kind: guessKind(title) })

/** Changes to a form's questions. */
export function useQuestions() {
  const { draft, change } = useFormDraft()
  const { questions } = draft

  const setQuestions = (update: (questions: Question[]) => Question[]) =>
    change((before) => {
      const questions = update(before.questions)
      return questions === before.questions ? before : { ...before, questions }
    })

  /** Puts the same question once more under itself, and gives back the new one's id. */
  function duplicate(question: Question): string {
    const copy = copyQuestion(question)
    setQuestions((before) => before.toSpliced(before.findIndex(({ id }) => id === question.id) + 1, 0, copy))
    return copy.id
  }

  const edit = (id: string, changed: Partial<Question>) =>
    setQuestions((before) => before.map((question) => (question.id === id ? { ...question, ...changed } : question)))

  const setKind = (id: string, kind: QuestionKind) =>
    setQuestions((before) => before.map((question) => (question.id === id ? withKind(question, kind) : question)))

  function moveTo(id: string, to: number): void {
    setQuestions((before) => {
      const moved = before.find((question) => question.id === id)
      return moved ? before.filter((question) => question !== moved).toSpliced(to, 0, moved) : before
    })
  }

  return { questions, isFull: questions.length >= mostQuestions, setQuestions, edit, setKind, duplicate, moveTo }
}
