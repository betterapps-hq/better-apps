import type { Question } from "../questions/question"
import type { FormContent } from "./formContent"

/** One thing that people don't see yet, for the list before publishing. */
export interface FormChange {
  /** What it's about: a question, or a part of the form. */
  subject: Question | "name" | "look" | "order" | "thanks"
  title: string
  /** What's different, such as "New help text". */
  what: string
}

const same = (one: unknown, other: unknown) => JSON.stringify(one) === JSON.stringify(other)

/** What's different about each part of a question, the most telling first. */
const questionParts: readonly (readonly [string, (question: Question) => unknown])[] = [
  ["Another kind", ({ kind }) => kind],
  ["New words", ({ title }) => title],
  ["New help text", ({ help }) => help],
  ["New example", ({ example }) => example],
  ["New options", ({ options }) => options],
  ["New limits", ({ lowest, highest, firstDay, lastDay }) => [lowest, highest, firstDay, lastDay]],
  ["Another look", ({ shape }) => shape],
  ["Other files", ({ accepts }) => accepts]
]

function describeQuestion(before: Question | undefined, now: Question): string | null {
  if (!before) {
    return "New question"
  }
  const parts = questionParts.filter(([, read]) => !same(read(before), read(now))).map(([words]) => words)
  if (before.isRequired !== now.isRequired) {
    parts.push(now.isRequired ? "Has to be answered" : "Can be left empty")
  }
  const [first, ...rest] = parts
  return first ? [first, ...rest.map((part) => part.toLowerCase())].join(", ") : null
}

/** The questions both have, in the order of each. */
const shared = (questions: readonly Question[], others: readonly Question[]) =>
  questions.filter(({ id }) => others.some((other) => other.id === id)).map(({ id }) => id)

/** Everything that's different between the form people see and what the team has now. */
export function describeChanges(published: FormContent, draft: FormContent): FormChange[] {
  const changes: FormChange[] = []
  if (published.name !== draft.name || published.description !== draft.description) {
    const what = published.name === draft.name ? "New description" : "New name"
    changes.push({ subject: "name", title: draft.name || "Untitled form", what })
  }
  if (published.coverFileId !== draft.coverFileId || published.color !== draft.color) {
    const what = published.coverFileId === draft.coverFileId ? "Another color" : "Another photo"
    changes.push({ subject: "look", title: "Cover and color", what })
  }
  for (const question of draft.questions) {
    const before = published.questions.find(({ id }) => id === question.id)
    const what = describeQuestion(before, question)
    if (what) {
      changes.push({ subject: question, title: question.title || "A question without words", what })
    }
  }
  for (const question of published.questions) {
    if (!draft.questions.some(({ id }) => id === question.id)) {
      changes.push({ subject: question, title: question.title, what: "Deleted" })
    }
  }
  if (!same(shared(published.questions, draft.questions), shared(draft.questions, published.questions))) {
    changes.push({ subject: "order", title: "The questions", what: "Another order" })
  }
  if (!same(published.thanks, draft.thanks) || published.sendLabel !== draft.sendLabel) {
    const isMessage = published.thanks.message !== draft.thanks.message
    changes.push({ subject: "thanks", title: "Thank-you page", what: isMessage ? "New message" : "New settings" })
  }
  return changes
}
