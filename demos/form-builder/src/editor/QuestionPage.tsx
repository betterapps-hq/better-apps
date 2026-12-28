import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@buildkitgg/shadcn"
import { ArrowDownIcon, ArrowUpIcon, CopyIcon, EllipsisIcon, Trash2Icon } from "lucide-react"
import { useId } from "react"
import { kindDetails } from "../questions/kindDetails"
import type { Question } from "../questions/question"
import { titleId } from "./ids"
import { KindMenu } from "./KindMenu"
import { MustAnswer } from "./MustAnswer"
import { PartPage } from "./PartPage"
import { QuestionLook } from "./QuestionLook"
import { QuestionSettings } from "./QuestionSettings"
import { QuestionTitle } from "./QuestionTitle"
import { useDeleteQuestion } from "./useDeleteQuestion"
import type { OpenParts } from "./useOpenPart"
import { useQuestions } from "./useQuestions"

interface QuestionPageProps {
  question: Question
  parts: OpenParts
}

/** One question with everything about it, on a phone. */
export function QuestionPage({ question, parts }: QuestionPageProps) {
  const { questions, isFull, moveTo, duplicate } = useQuestions()
  const deleteQuestion = useDeleteQuestion()
  const kindId = useId()
  const at = questions.indexOf(question)
  return (
    <PartPage
      title={kindDetails(question.kind).label}
      onClose={parts.close}
      menu={
        <DropdownMenu>
          <DropdownMenuTrigger
            render={<Button variant="ghost" className="button-quiet button-icon" aria-label="More for this question" />}
          >
            <EllipsisIcon />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="is-sheet-on-phone">
            <p className="menu-title">{question.title || "This question"}</p>
            <DropdownMenuItem disabled={isFull} onClick={() => parts.openPart(duplicate(question))}>
              <CopyIcon />
              Duplicate
            </DropdownMenuItem>
            <DropdownMenuItem
              variant="destructive"
              onClick={() => {
                parts.close()
                deleteQuestion(question)
              }}
            >
              <Trash2Icon />
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      }
    >
      <div className="setting">
        <label htmlFor={titleId(question.id)} className="setting-label">
          Question
        </label>
        <QuestionTitle key={question.id} question={question} parts={parts} />
      </div>
      <div className="setting">
        <label htmlFor={kindId} className="setting-label">
          Kind
        </label>
        <KindMenu id={kindId} question={question} />
      </div>
      <QuestionSettings key={`${question.id}-settings`} question={question} />
      <MustAnswer question={question} />
      <div className="part-moves">
        <Button
          variant="outline"
          className="button-line"
          disabled={at === 0}
          onClick={() => moveTo(question.id, at - 1)}
        >
          <ArrowUpIcon />
          Move up
        </Button>
        <Button
          variant="outline"
          className="button-line"
          disabled={at === questions.length - 1}
          onClick={() => moveTo(question.id, at + 1)}
        >
          <ArrowDownIcon />
          Move down
        </Button>
      </div>
      <QuestionLook question={question} />
    </PartPage>
  )
}
