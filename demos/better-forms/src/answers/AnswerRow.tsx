import { Link } from "@tanstack/react-router"
import { Marks } from "../components/Marks"
import { useDates } from "../lib/useDates"
import type { ResponseDetails } from "../server/responses.server"
import { AnswerPicture } from "./AnswerPicture"
import { answerRowId, useOpenAnswer } from "./useOpenAnswer"

interface AnswerRowProps {
  answer: ResponseDetails
  isOpen: boolean
  /** Whether an app should have a copy of it by now, and doesn't. */
  isCopyMissing: boolean
}

/** One answer in short, which opens it. */
export function AnswerRow({ answer, isOpen, isCopyMissing }: AnswerRowProps) {
  const { id, summary, createdAt, changedAt } = answer
  const dates = useDates()
  const { linkOptions } = useOpenAnswer()
  return (
    <Link
      from="/forms/$formId/answers"
      to="."
      search={(previous) => ({ ...previous, answer: id })}
      {...linkOptions}
      id={answerRowId(id)}
      className={`answer-row ${isOpen ? "is-open" : ""}`}
      aria-current={isOpen}
    >
      <AnswerPicture answer={answer} />
      <span className="answer-row-words">
        <span className="answer-row-title">
          <span className="in-pen one-line">{summary.title}</span>
          {changedAt && <span className="pill is-yellow">Changed</span>}
          {isCopyMissing && <span className="pill is-bad">Copy hasn’t arrived</span>}
        </span>
        {summary.preview && <span className="muted one-line">{summary.preview}</span>}
      </span>
      {summary.rating && <Marks {...summary.rating} />}
      <span className="answer-row-sent">
        {summary.name && <strong className="one-line">{summary.name}</strong>}
        <span className="muted">{dates.time(createdAt)}</span>
      </span>
    </Link>
  )
}
