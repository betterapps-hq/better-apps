import { useSortable } from "@dnd-kit/react/sortable"
import { describeKind } from "../questions/kindDetails"
import type { Question } from "../questions/question"
import { QuestionPicture } from "../questions/QuestionPicture"
import { GripButton } from "./GripButton"
import { rowId } from "./ids"
import { OpenQuestion } from "./OpenQuestion"
import type { OpenParts } from "./useOpenPart"
import { useQuestions } from "./useQuestions"

interface QuestionItemProps {
  question: Question
  at: number
  isOpen: boolean
  parts: OpenParts
}

/** A question in the editor: a row, or its settings while it's open. */
export function QuestionItem({ question, at, isOpen, parts }: QuestionItemProps) {
  const { id, title, isRequired } = question
  const { questions, moveTo } = useQuestions()
  const { ref, handleRef, isDragging } = useSortable({ id, index: at })
  const grip = (
    <GripButton
      handleRef={handleRef}
      name={title || "the question without words"}
      at={at}
      of={questions.length}
      onMove={(to) => moveTo(id, to)}
    />
  )
  if (isOpen) {
    return (
      <li ref={ref} className="question-open is-open">
        {grip}
        <OpenQuestion question={question} at={at} parts={parts} />
      </li>
    )
  }
  return (
    <li ref={ref} className={`question-row ${isDragging ? "is-dragging" : ""}`}>
      {grip}
      <button type="button" id={rowId(id)} className="question-button" onClick={() => parts.openPart(id)}>
        <span className="tile" aria-hidden="true">
          <QuestionPicture question={question} />
        </span>
        <span className="question-name">
          {title || <span className="muted">A question without words</span>}
          {isRequired && (
            <span className="must-answer">
              <span aria-hidden="true"> *</span>
              <span className="visually-hidden">, has to be answered</span>
            </span>
          )}
        </span>
        <span className="question-kind">{describeKind(question)}</span>
      </button>
    </li>
  )
}
