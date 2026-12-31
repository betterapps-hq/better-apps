import type { QuestionOption } from "../../questions/question"

/** The options people can pick. One without words isn't ready. */
export const readyOptions = (options: readonly QuestionOption[]) => options.filter(({ label }) => label.trim())

/** Whether short options stand two next to each other where there's room. */
export const isInPairs = (options: readonly QuestionOption[]) =>
  options.length > 3 && options.every(({ label }) => label.length <= 22)
