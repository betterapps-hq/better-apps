import { z } from "zod"
import type { AnswerValues } from "../answers/answerValues"
import { hasExample, hasOptions, questionKinds, type Question, type QuestionKind } from "../questions/question"

const keptAnswer = z.object({
  /** The same one again, so an answer that did arrive isn't saved twice. */
  secret: z.uuid(),
  values: z.record(z.string(), z.array(z.string())),
  /** What kind each question was then. */
  kinds: z.record(z.string(), z.enum(questionKinds)),
  files: z.record(
    z.string(),
    z.object({ id: z.string(), name: z.string(), contentType: z.string(), size: z.number(), url: z.string() })
  )
})

/** An answer that isn't sent yet, kept in the browser so closing the page doesn't lose it. */
export type KeptAnswer = z.infer<typeof keptAnswer>

/** Whether an answer to a question of one kind can be one to a question of the other. */
const isAlike = (one: QuestionKind, other: QuestionKind) =>
  one === other || (hasExample(one) && hasExample(other)) || (hasOptions(one) && hasOptions(other))

/**
 * What someone answered before, without what the form doesn't take anymore. A team can give a question another kind or
 * other options in the meantime, and nobody could see or remove an answer that isn't one of those.
 */
export function stillFits(questions: readonly Question[], { values, kinds }: KeptAnswer): AnswerValues {
  return Object.fromEntries(
    questions.flatMap(({ id, kind, options }) => {
      const before = kinds[id]
      const given = values[id] ?? []
      if (!before || !isAlike(before, kind)) {
        return []
      }
      return [[id, hasOptions(kind) ? given.filter((value) => options.some((option) => option.id === value)) : given]]
    })
  )
}

const keyOf = (formId: string) => `better-forms-answer-${formId}`

/** The answer someone started, or `null`, also where the browser doesn't let pages keep anything. */
export function readKept(formId: string): KeptAnswer | null {
  try {
    const saved = localStorage.getItem(keyOf(formId))
    return saved ? (keptAnswer.safeParse(JSON.parse(saved)).data ?? null) : null
  } catch {
    return null
  }
}

/** Gives back whether the browser kept it. */
export function keepAnswer(formId: string, answer: KeptAnswer): boolean {
  try {
    localStorage.setItem(keyOf(formId), JSON.stringify(answer))
    return true
  } catch {
    return false
  }
}

export function forgetAnswer(formId: string): void {
  try {
    localStorage.removeItem(keyOf(formId))
  } catch {
    // Nothing was kept here either.
  }
}
