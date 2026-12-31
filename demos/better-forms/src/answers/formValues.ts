import { format, parseISO } from "date-fns"
import type { Question } from "../questions/question"
import { agreed, type AnswerValues } from "./answerValues"
import { whyNotAnswer } from "./whyNotAnswer"

/** What the form on the page holds, grouped by what a field takes. Each group has the answers by question id. */
export interface FormValues {
  text: Record<string, string>
  /** One choice, or a rating. */
  choice: Record<string, string | null>
  choices: Record<string, string[]>
  day: Record<string, Date | null>
  files: Record<string, string[]>
  agreed: Record<string, boolean>
  /** Which questions have files that are still going up. */
  uploading: Record<string, boolean>
}

type Group = Exclude<keyof FormValues, "uploading">

const groups = {
  shortText: "text",
  longText: "text",
  email: "text",
  number: "text",
  oneChoice: "choice",
  dropdown: "choice",
  rating: "choice",
  severalChoices: "choices",
  date: "day",
  file: "files",
  agreement: "agreed"
} as const satisfies Record<Question["kind"], Group>

type Named = Pick<Question, "id" | "kind">
type CountedQuestion = Pick<Question, "id" | "kind" | "isRequired">

/** Where a question's answer is in the form, such as `text.q_name`. */
export const fieldName = ({ id, kind }: Named) => `${groups[kind]}.${id}` as const

/** What a field of each group holds, as it's sent. */
export const given = {
  text: (value: string) => [value.trim()].filter(Boolean),
  choice: (value: string | null) => (value ? [value] : []),
  choices: (value: string[]) => value,
  day: (value: Date | null) => (value ? [format(value, "yyyy-MM-dd")] : []),
  files: (value: string[]) => value,
  agreed: (value: boolean) => (value ? [agreed] : [])
}

/** The form filled in with what someone answered before, or empty. */
export function toFormValues(questions: readonly Named[], answers: AnswerValues = {}): FormValues {
  const values: FormValues = { text: {}, choice: {}, choices: {}, day: {}, files: {}, agreed: {}, uploading: {} }
  for (const { id, kind } of questions) {
    const before = answers[id] ?? []
    const [first] = before
    switch (groups[kind]) {
      case "text": {
        values.text[id] = first ?? ""
        break
      }
      case "choice": {
        values.choice[id] = first ?? null
        break
      }
      case "choices": {
        values.choices[id] = before
        break
      }
      case "day": {
        values.day[id] = first ? parseISO(first) : null
        break
      }
      case "files": {
        values.files[id] = before
        break
      }
      case "agreed": {
        values.agreed[id] = first === agreed
        break
      }
    }
  }
  return values
}

/** One question's answer as it's sent. Empty when there's none. */
export function readAnswer(values: FormValues, { id, kind }: Named): string[] {
  switch (groups[kind]) {
    case "text": {
      return given.text(values.text[id] ?? "")
    }
    case "choice": {
      return given.choice(values.choice[id] ?? null)
    }
    case "choices": {
      return given.choices(values.choices[id] ?? [])
    }
    case "day": {
      return given.day(values.day[id] ?? null)
    }
    case "files": {
      return given.files(values.files[id] ?? [])
    }
    case "agreed": {
      return given.agreed(values.agreed[id] ?? false)
    }
  }
}

/** Everything someone answered, without the questions they left empty. */
export function toAnswerValues(questions: readonly Named[], values: FormValues): AnswerValues {
  return Object.fromEntries(
    questions.map((question) => [question.id, readAnswer(values, question)] as const).filter(([, sent]) => sent.length)
  )
}

/** How far someone is. Something they don't have to agree to isn't a question they've left open, so it doesn't count. */
export function countAnswered(questions: readonly CountedQuestion[], values: FormValues) {
  const counted = questions.filter(({ kind, isRequired }) => kind !== "agreement" || isRequired)
  return { answered: Object.keys(toAnswerValues(counted, values)).length, all: counted.length }
}

/**
 * Checks a question's answer when someone leaves it, once there's something in it, and again before it's sent. `read`
 * gives what the field holds as it's sent.
 */
export function answerChecks<TValue>(question: Question, read: (value: TValue) => string[]) {
  return {
    onBlur: ({ value }: { value: TValue }) => {
      const sent = read(value)
      return sent.length > 0 ? whyNotAnswer(question, sent) : undefined
    },
    onSubmit: ({ value }: { value: TValue }) => whyNotAnswer(question, read(value))
  }
}
