import { QuestionItem } from "./QuestionItem"
import { SortableList } from "./SortableList"
import type { OpenParts } from "./useOpenPart"
import { useQuestions } from "./useQuestions"

interface QuestionRowsProps {
  parts: OpenParts
  isPhone: boolean
}

/** The form's questions, one on each row, in an order that can be changed by dragging or with the arrow keys. */
export function QuestionRows({ parts, isPhone }: QuestionRowsProps) {
  const { questions, moveTo } = useQuestions()
  // On a phone a new question is in a sheet, so it isn't in the list until it's added.
  const shown = questions.filter(({ id }) => !(isPhone && parts.open?.isNew && parts.open.id === id))
  return (
    <SortableList label="Questions" className="question-rows" onMove={moveTo}>
      {shown.map((question, at) => (
        <QuestionItem
          key={question.id}
          question={question}
          at={at}
          isOpen={!isPhone && parts.open?.id === question.id}
          parts={parts}
        />
      ))}
    </SortableList>
  )
}
