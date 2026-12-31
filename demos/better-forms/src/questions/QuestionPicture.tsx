import { createElement } from "react"
import { questionIcon } from "./kindDetails"
import type { Question } from "./question"

type QuestionPictureProps = { question: Question; className?: string }

/** The picture for what a question asks. */
export function QuestionPicture({ question, className }: QuestionPictureProps) {
  return createElement(questionIcon(question), { className })
}
