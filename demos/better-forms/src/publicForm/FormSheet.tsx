import { useStore } from "@tanstack/react-form"
import type { ReactNode } from "react"
import type { Answers } from "../answers/answerValues"
import { countAnswered } from "../answers/formValues"
import { asksName, type Question } from "../questions/question"
import type { ShownFile } from "../server/files.server"
import type { KnownFiles } from "./fields/questionProps"
import { QuestionBox } from "./QuestionBox"
import type { AnswerForm } from "./useAnswerForm"

interface FormSheetProps {
  form: AnswerForm
  questions: readonly Question[]
  files: KnownFiles
  onFile: (file: ShownFile) => void
  /** What was answered before, when someone changes their answer. */
  before?: Answers
  /** The question the editor has open. */
  marked?: string | undefined
  /** What sends it. */
  children: ReactNode
}

/** The questions in lines. Where there's room, someone's name shares one with the email address after it. */
function toLines(questions: readonly Question[]): Question[][] {
  const lines: Question[][] = []
  for (const question of questions) {
    const line = lines.at(-1)
    if (question.kind === "email" && line?.length === 1 && asksName(line[0]!)) {
      line.push(question)
    } else {
      lines.push([question])
    }
  }
  return lines
}

/** The sheet with every question on it. */
export function FormSheet({ form, questions, files, onFile, before, marked, children }: FormSheetProps) {
  const { answered, all } = countAnswered(
    questions,
    useStore(form.store, ({ values }) => values)
  )
  return (
    <form.AppForm>
      <form.Form className="pad paper form-sheet" aria-label="Your answer">
        <div className="pad-top">
          <span>
            <strong>Your answer</strong>{" "}
            <span className="only-wide">
              {answered} of {all} answered
            </span>
          </span>
          {questions.some(({ isRequired }) => isRequired) && (
            <span>
              <span className="must-answer" aria-label="A star">
                *
              </span>{" "}
              has to be answered
            </span>
          )}
        </div>
        <div className="form-questions">
          {toLines(questions).map((line) => (
            <div key={line[0]!.id} className={line.length > 1 ? "question-pair" : "sheet-line"}>
              {line.map((question) => (
                <QuestionBox
                  key={question.id}
                  form={form}
                  question={question}
                  files={files}
                  onFile={onFile}
                  before={before?.[question.id]}
                  isMarked={question.id === marked}
                />
              ))}
            </div>
          ))}
          <div className="form-send">{children}</div>
        </div>
      </form.Form>
    </form.AppForm>
  )
}
