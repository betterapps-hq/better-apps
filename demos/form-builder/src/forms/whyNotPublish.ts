import { hasOptions, type Question } from "../questions/question"
import { readyQuestions, type FormContent } from "./formContent"

/** What a form still needs before people can see it, and where. */
export interface Missing {
  /** `name`, or the question's id. */
  where: string
  words: string
}

/** Why nobody could answer a question, or nothing. */
function whyNotAsk({ kind, title, options, lowest, highest, firstDay, lastDay }: Question): string | undefined {
  if (hasOptions(kind) && !options.some(({ label }) => label.trim())) {
    return `Add an option to “${title}” before you publish it`
  }
  if (kind === "number" && lowest !== null && highest !== null && lowest > highest) {
    return `The lowest number for “${title}” is more than the highest. Change one before you publish it`
  }
  return kind === "date" && firstDay && lastDay && firstDay > lastDay
    ? `The first day for “${title}” is after the last. Change one before you publish it`
    : undefined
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
  for (const question of questions) {
    const words = whyNotAsk(question)
    if (words) {
      return { where: question.id, words }
    }
  }
  return null
}
