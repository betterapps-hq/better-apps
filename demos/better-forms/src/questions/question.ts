import { z } from "zod"

/** The kinds of questions a form can ask, in the order people pick from. */
export const questionKinds = [
  "shortText",
  "longText",
  "email",
  "number",
  "date",
  "oneChoice",
  "severalChoices",
  "dropdown",
  "rating",
  "file",
  "agreement"
] as const

export type QuestionKind = (typeof questionKinds)[number]

/** The most letters a question and an option can have. */
export const longestTitle = 200
export const longestOption = 100

/** The most options a question can have. */
export const mostOptions = 50

const optionSchema = z.object({
  id: z.string().regex(/^o_[a-z0-9]{1,20}$/),
  label: z.string().max(longestOption),
  /** The name of a small picture beside it, from `optionIcons`. */
  icon: z.string().max(30).nullable()
})

/** One of the answers people can pick. It keeps its id when its words change. */
export type QuestionOption = z.infer<typeof optionSchema>

const day = z.iso.date().nullable()

/**
 * A question with the settings of every kind, so changing its kind and back loses nothing. It keeps its id when its words
 * change, which keeps its answers together.
 */
export const questionSchema = z.object({
  id: z.string().regex(/^q_[a-z0-9]{1,20}$/),
  kind: z.enum(questionKinds),
  title: z.string().max(longestTitle),
  /** More about what to answer, under the question. */
  help: z.string().max(300),
  /** What an empty box shows, such as "A toaster, a coat, a radio". */
  example: z.string().max(100),
  isRequired: z.boolean(),
  options: z.array(optionSchema).max(mostOptions),
  lowest: z.number().nullable(),
  highest: z.number().nullable(),
  /** The first and last day people can pick, such as `2027-01-16`. */
  firstDay: day,
  lastDay: day,
  /** What a rating is drawn with. */
  shape: z.enum(["stars", "hearts"]),
  /** Which files people can add. */
  accepts: z.enum(["photos", "documents", "anything"])
})

export type Question = z.infer<typeof questionSchema>

const letters = () => crypto.randomUUID().replaceAll("-", "").slice(0, 12)

export const newQuestionId = (): string => `q_${letters()}`

export const newOption = (label = "", icon: string | null = null): QuestionOption => ({
  id: `o_${letters()}`,
  label,
  icon
})

/** Whether people pick from a list of options. */
export const hasOptions = (kind: QuestionKind): boolean =>
  kind === "oneChoice" || kind === "severalChoices" || kind === "dropdown"

/** Whether people type the answer, so an empty box can show an example. */
export const hasExample = (kind: QuestionKind): boolean =>
  kind === "shortText" || kind === "longText" || kind === "email" || kind === "number"

/** A question with nothing set but what's given. */
export function newQuestion(question: Partial<Question> = {}): Question {
  const kind = question.kind ?? "shortText"
  return {
    id: newQuestionId(),
    kind,
    title: "",
    help: "",
    example: "",
    isRequired: false,
    options: hasOptions(kind) ? [newOption(), newOption()] : [],
    lowest: null,
    highest: null,
    firstDay: null,
    lastDay: null,
    shape: "stars",
    accepts: "photos",
    ...question
  }
}

/** The same question with another kind. A list of options starts with two empty ones. */
export function withKind(question: Question, kind: QuestionKind): Question {
  const needsOptions = hasOptions(kind) && question.options.length === 0
  return { ...question, kind, ...(needsOptions ? { options: [newOption(), newOption()] } : {}) }
}

/** Whether it asks for the name of whoever answers, whose first word is then what a thank-you calls them. */
export const asksName = ({ kind, title }: Pick<Question, "kind" | "title">): boolean =>
  kind === "shortText" && /\bname\b/i.test(title)
