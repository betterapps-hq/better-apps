import { usePreference } from "@buildkitgg/react-preferences"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@buildkitgg/shadcn"
import { Link } from "@tanstack/react-router"
import { ArrowDownIcon } from "lucide-react"
import { Marks } from "../components/Marks"
import { preferences } from "../lib/preferences"
import { useDates } from "../lib/useDates"
import { useNow } from "../lib/useNow"
import type { Question } from "../questions/question"
import type { ResponseDetails } from "../server/responses.server"
import { AnswerPicture } from "./AnswerPicture"
import { shownColumns } from "./columns"
import { joinWords } from "./words"

interface AnswerTableProps {
  questions: readonly Question[]
  answers: readonly ResponseDetails[]
}

/** Answers with a column for each question. A row opens its answer. */
export function AnswerTable({ questions, answers }: AnswerTableProps) {
  const [picked = {}] = usePreference(preferences, "columns")
  const { columns, isFromShown } = shownColumns(questions, picked)
  const shown = columns.filter(({ isShown }) => isShown).map(({ question }) => question)
  const dates = useDates()
  const now = useNow()

  function sent(date: Date): string {
    if (dates.isSameDay(date, now)) {
      return dates.time(date)
    }
    return dates.heading(date, now) === "Yesterday" ? "Yesterday" : dates.shortDay(date)
  }

  return (
    <div className="answer-table card">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>
              <span className="visually-hidden">Answer</span>
            </TableHead>
            {shown.map(({ id, title, kind }) => (
              <TableHead key={id} className={kind === "rating" ? "is-short" : ""}>
                <span className="one-line">{title}</span>
              </TableHead>
            ))}
            {isFromShown && <TableHead>Came from</TableHead>}
            <TableHead aria-sort="descending" className="is-sorted">
              Sent <ArrowDownIcon className="icon" />
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {answers.map((answer) => (
            <TableRow key={answer.id}>
              <TableCell>
                <Link
                  from="/forms/$formId/answers"
                  to="."
                  search={({ search }) => ({ search, answer: answer.id })}
                  className="answer-table-link"
                  aria-label={`Open “${answer.summary.title}”`}
                >
                  <AnswerPicture answer={answer} />
                </Link>
              </TableCell>
              {shown.map((question) => (
                <TableCell key={question.id}>
                  <AnswerCell question={question} answer={answer} />
                </TableCell>
              ))}
              {isFromShown && <TableCell className="muted">{answer.from ?? "The address itself"}</TableCell>}
              <TableCell className="muted">
                <time dateTime={answer.createdAt.toISOString()}>{sent(answer.createdAt)}</time>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}

interface AnswerCellProps {
  question: Question
  answer: ResponseDetails
}

function AnswerCell({ question: { id, shape }, answer: { answers, changes, content } }: AnswerCellProps) {
  const given = answers[id]
  // The question may have been of another kind when they answered.
  const kind = content.questions.find((asked) => asked.id === id)?.kind
  return (
    <span className="answer-cell">
      {kind === "rating" && given?.[0] ? (
        <Marks value={Number(given[0].value)} shape={shape} />
      ) : (
        <span className="in-pen one-line">{joinWords(given)}</span>
      )}
      {changes.some(({ questionId }) => questionId === id) && <span className="pill is-yellow">Changed</span>}
    </span>
  )
}
