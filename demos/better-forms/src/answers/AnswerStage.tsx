import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@buildkitgg/shadcn"
import { ChevronDownIcon, ChevronLeftIcon, ChevronUpIcon, EllipsisIcon, Trash2Icon } from "lucide-react"
import { useEffect, useRef } from "react"
import { CopiesUnder } from "../copies/CopiesUnder"
import { useDates } from "../lib/useDates"
import { useIsNarrow } from "../lib/useIsNarrow"
import { Ticket } from "../publicForm/Ticket"
import type { ResponseDetails } from "../server/responses.server"
import { useViewer } from "../session/useViewer"
import { BeforeNote } from "./BeforeNote"
import { senderOf } from "./senderOf"
import { useDeleteAnswer } from "./useDeleteAnswer"
import { useOpenAnswer } from "./useOpenAnswer"

interface AnswerStageProps {
  formId: string
  answer: ResponseDetails
  /** Whether someone opened it, which on a phone puts it in the list's place. */
  isOpened: boolean
  newer: ResponseDetails | undefined
  older: ResponseDetails | undefined
  /** Opens the one after it, and reads more of them when it's near the last. */
  onOlder: () => void
}

/** One whole answer, with the ones before and after it a press away. */
export function AnswerStage({ formId, answer, isOpened, newer, older, onOlder }: AnswerStageProps) {
  const { id, number, content, answers, changes, files, from, createdAt } = answer
  const dates = useDates()
  const isNarrow = useIsNarrow()
  const { isManager } = useViewer()
  const { open, close } = useOpenAnswer()
  const deleteAnswer = useDeleteAnswer(formId)
  const heading = useRef<HTMLHeadingElement>(null)

  // It takes the list's place on a phone, so whoever listens hears what opened.
  useEffect(() => {
    if (isNarrow && isOpened) {
      heading.current?.focus()
    }
  }, [isNarrow, isOpened])

  const remove = () => void deleteAnswer(answer, () => open(isNarrow ? undefined : (older ?? newer)?.id))

  return (
    <aside className="side-stage answer-stage" aria-label="Open answer">
      <div className="answer-stage-in">
        <header className="answer-bar">
          <Button
            className="button-on-stage button-icon answer-back"
            aria-label="All answers"
            onClick={() => void close(id)}
          >
            <ChevronLeftIcon />
          </Button>
          <div className="grow">
            <h2 ref={heading} className="answer-sender one-line" tabIndex={-1}>
              {senderOf(answer)}
            </h2>
            <p className="answer-from one-line">{from ? `From “${from}”` : "From the form’s address"}</p>
          </div>
          <Button
            className="button-on-stage button-icon"
            aria-label="Newer answer"
            disabled={!newer}
            focusableWhenDisabled
            onClick={() => void open(newer?.id)}
          >
            <ChevronUpIcon />
          </Button>
          <Button
            className="button-on-stage button-icon"
            aria-label="Older answer"
            disabled={!older}
            focusableWhenDisabled
            onClick={onOlder}
          >
            <ChevronDownIcon />
          </Button>
          {isManager && (
            <>
              <Button className="button-on-stage answer-delete" onClick={remove}>
                <Trash2Icon />
                Delete
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button className="button-on-stage button-icon answer-more" aria-label="More for this answer" />
                  }
                >
                  <EllipsisIcon />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="is-sheet-on-phone">
                  <p className="menu-title">{answer.summary.title}</p>
                  <DropdownMenuItem variant="destructive" onClick={remove}>
                    <Trash2Icon />
                    Delete the answer
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          )}
        </header>
        {/* A long answer scrolls beside the list, also with the keyboard. */}
        <section
          key={id}
          className="answer-ticket"
          aria-label="What they answered"
          {...(isNarrow ? {} : { tabIndex: 0 })}
        >
          <Ticket
            isTall
            number={number}
            note={dates.moment(createdAt)}
            content={content}
            answers={answers}
            files={files}
            before={Object.fromEntries(
              changes.map((change) => [
                change.questionId,
                <BeforeNote key="before" change={change} sentAt={createdAt} />
              ])
            )}
          />
          {isManager && <CopiesUnder formId={formId} answer={answer} />}
        </section>
      </div>
    </aside>
  )
}
