import { newOption, newQuestionId, type Question } from "./question"

/** The same question once more, with ids of its own so its answers stay apart from the first one's. */
export const copyQuestion = (question: Question): Question => ({
  ...question,
  id: newQuestionId(),
  options: question.options.map(({ label, icon }) => newOption(label, icon))
})
