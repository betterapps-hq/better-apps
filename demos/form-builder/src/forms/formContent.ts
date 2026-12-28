import { z } from "zod"
import { asksName, newQuestion, questionSchema, type Question } from "../questions/question"

export const hexColor = z.string().regex(/^#[0-9a-f]{6}$/i)

/** The most questions a form can have. */
export const mostQuestions = 100

/** Everything people see on a form. The draft and each published form have their own. */
export const formContentSchema = z.object({
  name: z.string().max(100),
  description: z.string().max(500),
  questions: z.array(questionSchema).max(mostQuestions),
  /** The file of its cover photo. */
  coverFileId: z.string().max(100).nullable(),
  /** A color of its own, or `null` for the organization's. */
  color: hexColor.nullable(),
  /** What the button that sends it says. */
  sendLabel: z.string().max(40),
  thanks: z.object({
    /** With `{q_…}` where an answer goes, such as "Thank you, {q_name}". */
    title: z.string().max(200),
    message: z.string().max(1000),
    showsAnswers: z.boolean(),
    /** Whether people can change their answer until the form closes. */
    allowsChanges: z.boolean()
  })
})

export type FormContent = z.infer<typeof formContentSchema>

export const thanksTitle = (questions: readonly Question[]): string => {
  const name = questions.find(asksName)
  return name ? `Thank you, {${name.id}}` : "Thank you"
}

/** What a form says until someone changes it. */
export function newFormContent(content: Partial<FormContent> = {}): FormContent {
  const questions = content.questions ?? [newQuestion()]
  return {
    name: "",
    description: "",
    questions,
    coverFileId: null,
    color: null,
    sendLabel: "Send",
    thanks: { title: thanksTitle(questions), message: "", showsAnswers: true, allowsChanges: true },
    ...content
  }
}

/** The questions people see. One without words isn't ready to be asked. */
export const readyQuestions = ({ questions }: Pick<FormContent, "questions">): Question[] =>
  questions.filter(({ title }) => title.trim())
