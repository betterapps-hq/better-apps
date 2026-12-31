import type { FormContent } from "../forms/formContent"
import { hasOptions, type Question } from "../questions/question"
import type { Answers } from "./answerValues"
import { findTitled } from "./describeAnswer"

interface TicketParts {
  /** The questions whose answers are drawn at the top, without what was asked. */
  top: Question[]
  /** The rest, each with what was asked, in the form's order. Files have a place of their own. */
  facts: Question[]
}

/** Where each answer goes on a ticket. One that was taken back still has a place, so its team sees what it was. */
export function ticketParts(
  { questions }: Pick<FormContent, "questions">,
  answers: Answers,
  isChanged: (questionId: string) => boolean = () => false
): TicketParts {
  const answered = questions.filter(({ id }) => answers[id]?.length)
  const titled = findTitled(answered)
  const picked = answered.find(({ kind }) => hasOptions(kind))
  const rated = answered.find(({ kind }) => kind === "rating")
  const top = [...new Set([titled, picked, rated])].filter((question) => question !== undefined)
  return {
    top,
    facts: questions.filter(
      (question) =>
        question.kind !== "file" &&
        !top.includes(question) &&
        (Boolean(answers[question.id]?.length) || isChanged(question.id))
    )
  }
}
