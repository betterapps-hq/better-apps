import type { Question } from "../questions/question"

type Named = Pick<Question, "id" | "title">

/** A part of a thank-you's title: words, or a place for an answer, which is written as `{Your name}`. */
export interface TitlePart {
  text: string
  isAnswer: boolean
}

/** The title as it's typed, with each question's words where its answer goes. */
export function toTitleWords(title: string, questions: readonly Named[]): string {
  return title.replaceAll(/\{(q_[a-z0-9]+)\}/g, (_, id: string) => {
    const question = questions.find((each) => each.id === id)
    return question ? `{${question.title}}` : ""
  })
}

/** What was typed as it's saved, with each question's id, which stays when its words change. */
export function fromTitleWords(words: string, questions: readonly Named[]): string {
  return words.replaceAll(/\{([^{}]+)\}/g, (whole, title: string) => {
    const question = questions.find((each) => each.title === title)
    return question ? `{${question.id}}` : whole
  })
}

/** The typed title in parts, to draw the answers differently. */
export function splitTitle(words: string, questions: readonly Named[]): TitlePart[] {
  return words
    .split(/(\{[^{}]+\})/)
    .filter(Boolean)
    .map((text) => ({ text, isAnswer: questions.some(({ title }) => text === `{${title}}`) }))
}
