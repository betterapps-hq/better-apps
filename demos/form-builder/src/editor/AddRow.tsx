import { PlusIcon } from "lucide-react"
import { mostQuestions } from "../forms/formContent"
import { addId } from "./ids"
import type { OpenParts } from "./useOpenPart"
import { useQuestions } from "./useQuestions"

/** Adds a question at the end, or one for each line of a pasted list. */
export function AddRow({ parts: { open, addQuestion, addList } }: { parts: OpenParts }) {
  const { isFull } = useQuestions()
  if (isFull) {
    return (
      <div className="add-row">
        <p className="muted small add-full">This form has {mostQuestions} questions, the most it can have.</p>
      </div>
    )
  }
  return (
    <div className="add-row">
      <button
        type="button"
        id={addId}
        className="add-button"
        onClick={addQuestion}
        onPaste={(event) => {
          if (addList(event.clipboardData.getData("text/plain"))) {
            event.preventDefault()
          }
        }}
      >
        <span className="tile" aria-hidden="true">
          <PlusIcon />
        </span>
        Add a question
      </button>
      <span className="muted small add-hint">
        {open?.isNew ? "or press Enter" : "or paste a list, one on each line"}
      </span>
    </div>
  )
}
