import { Button } from "@buildkitgg/shadcn"
import { focusSoon } from "../lib/focusSoon"
import { hasOptions, type Question } from "../questions/question"
import { QuestionPicture } from "../questions/QuestionPicture"
import { titleId } from "./ids"
import { KindGrid } from "./KindGrid"
import { KindMenu } from "./KindMenu"
import { MustAnswer } from "./MustAnswer"
import { OptionList } from "./OptionList"
import { QuestionSettings } from "./QuestionSettings"
import { QuestionTitle } from "./QuestionTitle"
import { useDeleteQuestion } from "./useDeleteQuestion"
import type { OpenParts } from "./useOpenPart"
import { useQuestions } from "./useQuestions"

interface OpenQuestionProps {
  question: Question
  at: number
  parts: OpenParts
}

/** A question while someone changes it. A new one shows every kind it can be. */
export function OpenQuestion({ question, at, parts }: OpenQuestionProps) {
  const { questions, isFull, moveTo, duplicate } = useQuestions()
  const deleteQuestion = useDeleteQuestion()
  const isNew = Boolean(parts.open?.isNew)
  return (
    <>
      <span className="tile is-pen" aria-hidden="true">
        <QuestionPicture question={question} />
      </span>
      <div className="question-work">
        <div className="question-line">
          <QuestionTitle question={question} parts={parts} />
          {!isNew && <KindMenu question={question} />}
        </div>
        {isNew && <KindGrid question={question} />}
        {isNew ? (
          hasOptions(question.kind) && <OptionList question={question} />
        ) : (
          <QuestionSettings question={question} />
        )}
        <div className="question-end">
          <MustAnswer question={question} />
          <div className="question-actions">
            {!isNew && (
              <>
                <Button
                  variant="ghost"
                  className="button-quiet button-sm"
                  disabled={at === 0}
                  onClick={() => moveTo(question.id, at - 1)}
                >
                  Move up
                </Button>
                <Button
                  variant="ghost"
                  className="button-quiet button-sm"
                  disabled={at === questions.length - 1}
                  onClick={() => moveTo(question.id, at + 1)}
                >
                  Move down
                </Button>
                <Button
                  variant="ghost"
                  className="button-quiet button-sm"
                  disabled={isFull}
                  onClick={() => {
                    const id = duplicate(question)
                    parts.openPart(id)
                    focusSoon(titleId(id))
                  }}
                >
                  Duplicate
                </Button>
              </>
            )}
            <Button variant="ghost" className="button-quiet button-sm is-bad" onClick={() => deleteQuestion(question)}>
              Delete
            </Button>
            {isNew && (
              <Button variant="outline" className="button-line button-sm" onClick={parts.close}>
                Done
              </Button>
            )}
          </div>
        </div>
      </div>
    </>
  )
}
