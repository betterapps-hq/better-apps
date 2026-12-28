import { z } from "zod"

const keptAnswer = z.object({
  /** The same id again, so an answer that did arrive isn't sent twice. */
  responseId: z.uuid(),
  values: z.record(z.string(), z.array(z.string())),
  files: z.record(
    z.string(),
    z.object({ id: z.string(), name: z.string(), contentType: z.string(), size: z.number(), url: z.string() })
  )
})

/** An answer that isn't sent yet, kept in the browser so closing the page doesn't lose it. */
export type KeptAnswer = z.infer<typeof keptAnswer>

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
