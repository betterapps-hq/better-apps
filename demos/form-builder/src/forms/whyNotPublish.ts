import { hasOptions } from "../questions/question"
import { readyQuestions, type FormContent } from "./formContent"

/** What a form still needs before people can see it, and where. */
export interface Missing {
  /** `name`, or the question's id. */
  where: string
  words: string
}

export function whyNotPublish(content: FormContent): Missing | null {
  if (!content.name.trim()) {
    return { where: "name", words: "Give your form a name before you publish it" }
  }
  const questions = readyQuestions(content)
  const [first] = content.questions
  if (questions.length === 0) {
    return { where: first?.id ?? "questions", words: "Ask at least one question before you publish it" }
  }
  const empty = questions.find(({ kind, options }) => hasOptions(kind) && !options.some(({ label }) => label.trim()))
  return empty ? { where: empty.id, words: `Add an option to “${empty.title}” before you publish it` } : null
}
