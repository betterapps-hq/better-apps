import { readyQuestions, type FormContent } from "../forms/formContent"
import type { Question } from "./question"

/**
 * Every question a form has asked, by what's published of it, newest first. A question that was taken off comes last, and
 * a choice that was taken off after the ones that are there, since people answered with them.
 */
export function everyQuestion(versions: readonly Pick<FormContent, "questions">[]): Question[] {
  const asked = new Map<string, Question>()
  for (const question of versions.flatMap(readyQuestions)) {
    const newer = asked.get(question.id)
    const known = new Set(newer?.options.map(({ id }) => id))
    asked.set(
      question.id,
      newer
        ? { ...newer, options: [...newer.options, ...question.options.filter(({ id }) => !known.has(id))] }
        : question
    )
  }
  return [...asked.values()]
}
