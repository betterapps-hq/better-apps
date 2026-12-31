import { Button } from "@buildkitgg/shadcn"
import { Sheet } from "../dialogs/Sheet"
import { hasOptions, type Question } from "../questions/question"
import { KindGrid } from "./KindGrid"
import { QuestionTitle } from "./QuestionTitle"
import { useDeleteQuestion } from "./useDeleteQuestion"
import type { OpenParts } from "./useOpenPart"

interface AddSheetProps {
  question: Question
  parts: OpenParts
}

/** Adds a question on a phone: its words first, then the kind they sound like. */
export function AddSheet({ question, parts }: AddSheetProps) {
  const { id, kind, title } = question
  const deleteQuestion = useDeleteQuestion()
  return (
    <Sheet
      title="Add a question"
      // Closing it without adding it is the same as deleting it, with the same way back.
      onClose={() => {
        parts.close()
        if (title.trim()) {
          deleteQuestion(question)
        }
      }}
    >
      <QuestionTitle key={id} question={question} parts={parts} />
      <KindGrid question={question} most={5} />
      <Button
        className="button-wide button-big"
        disabled={!title.trim()}
        // A list still needs what people can pick.
        onClick={() => (hasOptions(kind) ? parts.openPart(id) : parts.close())}
      >
        Add the question
      </Button>
    </Sheet>
  )
}
