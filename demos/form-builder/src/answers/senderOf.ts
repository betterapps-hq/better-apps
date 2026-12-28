import type { FormContent } from "../forms/formContent"
import { asksName, type Question } from "../questions/question"
import type { ResponseDetails } from "../server/responses.server"
import type { Answers } from "./answerValues"
import { joinWords } from "./words"

function firstAnswer(
  { questions }: Pick<FormContent, "questions">,
  answers: Answers,
  isWanted: (question: Question) => boolean
): string | null {
  const answered = questions.find((question) => isWanted(question) && answers[question.id]?.length)
  return answered ? joinWords(answers[answered.id]) : null
}

/** The name on an answer, when its form asks for one. */
export const nameOf = ({ content, answers }: Pick<ResponseDetails, "content" | "answers">) =>
  firstAnswer(content, answers, asksName)

/** Who an answer is from, by its name or its email address. A form that asks for neither only has the number. */
export const senderOf = (answer: Pick<ResponseDetails, "content" | "answers" | "number">): string =>
  nameOf(answer) ??
  firstAnswer(answer.content, answer.answers, ({ kind }) => kind === "email") ??
  `Answer ${answer.number}`
