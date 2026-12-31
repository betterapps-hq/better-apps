import type { FormContent } from "../forms/formContent"
import { asksName, hasOptions, type Question } from "../questions/question"
import type { Answers } from "./answerValues"
import { joinWords } from "./words"

/** One answer in short, for a list. */
export interface AnswerSummary {
  /** What it's called: what someone answered to the first question that has words, such as "My gran's toaster". */
  title: string
  /** Whoever sent it, unless the title says so already. */
  name: string | null
  /** The longest text in it. */
  preview: string | null
  rating: { value: number; shape: Question["shape"] } | null
  /** The file id of its first photo. */
  photo: string | null
  /** The picture of the option they picked. */
  icon: string | null
  /** Where it can be written to. */
  email: string | null
}

const isText = ({ kind }: Question) => kind === "shortText" || kind === "longText"

/** The question whose answer an answer is called by, out of the ones with an answer. */
export const findTitled = (answered: readonly Question[]): Question | undefined =>
  answered.find(isText) ?? answered.find(({ kind }) => kind === "email") ?? answered[0]

/** Puts an answer in short, by what kinds of questions its form asks. */
export function describeAnswer({ questions }: Pick<FormContent, "questions">, answers: Answers): AnswerSummary {
  const answered = questions.filter(({ id }) => answers[id]?.length)
  const first = (matches: (question: Question) => boolean) => answered.find(matches)
  const said = (question: Question | undefined) => (question ? joinWords(answers[question.id]) : null)
  const value = (question: Question | undefined) => (question ? (answers[question.id]?.[0]?.value ?? null) : null)

  const titled = findTitled(answered)
  const named = first(asksName)
  const rated = first(({ kind }) => kind === "rating")
  const picked = first(({ kind }) => hasOptions(kind))
  const preview = first((question) => question.kind === "longText" && question !== titled)
  const email = first(({ kind }) => kind === "email")
  const icon = picked?.options.find(({ id }) => id === value(picked))?.icon ?? null
  return {
    title: said(titled) || "An empty answer",
    name: named === titled ? null : said(named),
    preview: said(preview) ?? (picked && picked !== titled ? said(picked) : null),
    rating: rated ? { value: Number(value(rated)), shape: rated.shape } : null,
    photo: value(first((question) => question.kind === "file" && question.accepts === "photos")),
    icon,
    email: email === titled ? null : value(email)
  }
}

/** A thank-you's title with the answers in it. A name is only its first word, as people are called. */
export function fillTitle({ questions, thanks }: FormContent, answers: Answers): string {
  return thanks.title
    .replace(/\{(q_[a-z0-9]+)\}/g, (_, id: string) => {
      const question = questions.find((each) => each.id === id)
      const words = joinWords(answers[id])
      return question && asksName(question) ? (words.trim().split(/\s+/)[0] ?? "") : words
    })
    .replace(/[\s,]+$/, "")
}
