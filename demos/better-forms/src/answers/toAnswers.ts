import type { Question } from "../questions/question"
import type { Answers, AnswerValues } from "./answerValues"
import { answerWords } from "./words"

/** What's on the sheet, with the words people read, as the server will have it. `files` are the ones it has already. */
export function toAnswers(
  questions: readonly Question[],
  values: AnswerValues,
  files: Readonly<Record<string, { name: string }>>
): Answers {
  const names = new Map(Object.entries(files).map(([id, { name }]) => [id, name]))
  return Object.fromEntries(
    questions.flatMap((question) => {
      const given = values[question.id]
      return given?.length
        ? [
            [
              question.id,
              given.map((value) => ({ value, words: answerWords(question, value, names.get(value)) }))
            ] as const
          ]
        : []
    })
  )
}
