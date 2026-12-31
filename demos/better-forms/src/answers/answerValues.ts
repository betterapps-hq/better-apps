/** What someone answered to each question, by its id. Every kind is a list of text, such as the ids of the choices. */
export type AnswerValues = Record<string, string[]>

/** One thing someone answered: what's saved, and what a person reads. */
export interface AnswerItem {
  value: string
  words: string
}

/** Everything someone answered, by the question's id. */
export type Answers = Record<string, AnswerItem[]>

/** What a ticked agreement is saved as. */
export const agreed = "yes"
