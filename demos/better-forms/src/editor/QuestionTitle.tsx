import { Input } from "@buildkitgg/shadcn"
import { useEffect, useRef } from "react"
import { guessKind } from "../questions/guessKind"
import { longestTitle, type Question } from "../questions/question"
import { titleId } from "./ids"
import { useFormDraft } from "./useFormDraft"
import type { OpenParts } from "./useOpenPart"
import { useQuestions } from "./useQuestions"

interface QuestionTitleProps {
  question: Question
  parts: OpenParts
}

/**
 * What a question asks. While it's new, its kind follows the words until someone picks one, Enter goes on to the next
 * question, and a pasted list becomes one question for each line.
 */
export function QuestionTitle({ question, parts }: QuestionTitleProps) {
  const { id, title, kind } = question
  const { edit, setKind } = useQuestions()
  const { missing } = useFormDraft()
  const box = useRef<HTMLInputElement>(null)
  const isNew = Boolean(parts.open?.isNew)
  const isMissing = missing?.where === id

  useEffect(() => box.current?.focus({ preventScroll: true }), [])

  function write(words: string) {
    if (isNew && kind === guessKind(title)) {
      setKind(id, guessKind(words))
    }
    edit(id, { title: words })
  }

  return (
    <div className="stack gap-2 grow">
      <Input
        ref={box}
        id={titleId(id)}
        className="question-title"
        aria-label="Question"
        aria-invalid={isMissing || undefined}
        aria-describedby={isMissing ? `${id}-missing` : undefined}
        placeholder="What do you want to ask?"
        maxLength={longestTitle}
        value={title}
        onChange={({ target }) => write(target.value)}
        onPaste={(event) => {
          if (isNew && !title.trim() && parts.addList(event.clipboardData.getData("text/plain"))) {
            event.preventDefault()
          }
        }}
        onKeyDown={({ key, nativeEvent }) => {
          if (key === "Escape" || (key === "Enter" && !nativeEvent.isComposing)) {
            if (key === "Enter" && isNew && title.trim()) {
              parts.addQuestion()
            } else {
              parts.close()
            }
          }
        }}
      />
      {isMissing && (
        <p id={`${id}-missing`} className="with-warning">
          {missing.words}
        </p>
      )}
    </div>
  )
}
