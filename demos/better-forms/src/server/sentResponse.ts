import type { Answers } from "../answers/answerValues"
import { describeAnswer } from "../answers/describeAnswer"
import { joinWords } from "../answers/words"
import type { FormContent } from "../forms/formContent"
import type { SentResponse } from "./events"

/** One answer, in the words that other apps get. */
export function sentResponse(
  { id, via }: Pick<SentResponse, "id" | "via">,
  content: Pick<FormContent, "questions">,
  answers: Answers
): SentResponse {
  return {
    id,
    title: describeAnswer(content, answers).title,
    via,
    answers: content.questions
      .filter((question) => answers[question.id]?.length)
      .map((question) => ({ label: question.title, value: joinWords(answers[question.id]) }))
  }
}
