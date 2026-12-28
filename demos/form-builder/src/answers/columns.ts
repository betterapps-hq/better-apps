import type { Question } from "../questions/question"

/** How many questions the table starts with. The others are in its Columns menu. */
const shownFirst = 5

/** The column that says which link an answer came by. */
export const fromColumn = "from"

/** The questions with a column. Photos are at the start of each row already. */
export const columnQuestions = (questions: readonly Question[]): Question[] =>
  questions.filter(({ kind, accepts }) => kind !== "file" || accepts !== "photos")

/** Which columns the table has: the first few, but for the ones someone turned on or off. */
export function shownColumns(questions: readonly Question[], picked: Readonly<Record<string, boolean>>) {
  const columns = columnQuestions(questions).map((question, at) => ({
    question,
    isShown: picked[question.id] ?? at < shownFirst
  }))
  return { columns, isFromShown: picked[fromColumn] ?? true }
}
