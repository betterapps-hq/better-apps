import type { Question } from "../../questions/question"
import type { ShownFile } from "../../server/files.server"
import type { AnswerForm } from "../useAnswerForm"

/** What every kind of question needs to be answered. */
export interface QuestionProps {
  form: AnswerForm
  question: Question
}

/** The files someone added, by id, with those from before. */
export type KnownFiles = Readonly<Record<string, ShownFile>>

/** What each kind's field says about its question. */
export const askedWith = ({ title, help, isRequired, kind }: Question) => ({
  label: title,
  hint: help || undefined,
  required: isRequired,
  fieldProps: { className: `question is-${kind}` }
})
