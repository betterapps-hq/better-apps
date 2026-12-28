import { format, parseISO } from "date-fns"
import type { Question } from "../questions/question"
import type { AnswerItem } from "./answerValues"

/** What a person reads for one answer. A file's is its name, which only the server knows. */
export function answerWords(question: Question, value: string, fileName?: string): string {
  switch (question.kind) {
    case "oneChoice":
    case "severalChoices":
    case "dropdown": {
      return question.options.find(({ id }) => id === value)?.label ?? value
    }
    case "date": {
      return format(parseISO(value), "EEEE, MMMM d, yyyy")
    }
    case "rating": {
      return `${value} of 5`
    }
    case "file": {
      return fileName ?? "A file"
    }
    case "agreement": {
      return "Yes"
    }
    default: {
      return value
    }
  }
}

/** Several answers to one question in one line, such as "January 16, February 20". */
export const joinWords = (items: readonly AnswerItem[] = []): string => items.map(({ words }) => words).join(", ")
