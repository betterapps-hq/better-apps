import { format } from "date-fns"
import type { Answers } from "../answers/answerValues"
import { answerWords } from "../answers/words"
import { asksName, type Question } from "../questions/question"

function sampleValue(question: Question): string | undefined {
  const { kind, example, lowest, firstDay, options } = question
  switch (kind) {
    case "shortText": {
      return asksName(question) ? "Priya Nair" : example || "A few words"
    }
    case "longText": {
      return example || "A little more about it."
    }
    case "email": {
      return "priya@example.com"
    }
    case "number": {
      return String(lowest ?? 3)
    }
    case "date": {
      return firstDay ?? format(new Date(), "yyyy-MM-dd")
    }
    case "rating": {
      return "4"
    }
    case "agreement": {
      return "yes"
    }
    case "file": {
      return undefined
    }
    default: {
      return options.find(({ label }) => label.trim())?.id
    }
  }
}

/** Something to every question, to show what the thank-you page looks like. */
export function sampleAnswers(questions: readonly Question[]): Answers {
  return Object.fromEntries(
    questions.flatMap((question) => {
      const value = sampleValue(question)
      return value ? [[question.id, [{ value, words: answerWords(question, value) }]] as const] : []
    })
  )
}
