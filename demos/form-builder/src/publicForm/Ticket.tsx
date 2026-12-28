import type { ReactNode } from "react"
import type { Answers } from "../answers/answerValues"
import { describeAnswer } from "../answers/describeAnswer"
import { ticketParts } from "../answers/ticketParts"
import { joinWords } from "../answers/words"
import { Marks } from "../components/Marks"
import type { FormContent } from "../forms/formContent"
import { hasOptions } from "../questions/question"
import type { KnownFiles } from "./fields/questionProps"
import { TicketFiles } from "./TicketFiles"

interface TicketProps {
  number: number
  /** Beside its number, such as the form's name or when it came. */
  note: ReactNode
  content: Pick<FormContent, "questions">
  answers: Answers
  files: KnownFiles
  /** Whether its photo has the ticket's whole width, over its title. */
  isTall?: boolean
  /** What each changed answer was before, by question. */
  before?: Readonly<Record<string, ReactNode>>
}

/** One answer, written on the pad. */
export function Ticket({ number, note, content, answers, files, isTall = false, before = {} }: TicketProps) {
  const { title, photo, rating } = describeAnswer(content, answers)
  const { top, facts } = ticketParts(content, answers, (id) => id in before)
  const picked = top.find(({ kind }) => hasOptions(kind))
  const kind = joinWords(picked && answers[picked.id])
  const shown = photo ? files[photo] : undefined
  const fileQuestions = content.questions.filter((question) => question.kind === "file")
  return (
    <article className="ticket paper" aria-label={`Answer ${number}`}>
      <header className="ticket-top">
        <span className="ticket-number">No. {number}</span>
        <span className="one-line">{note}</span>
      </header>
      {isTall && shown && <img className="ticket-cover" src={shown.url} alt={`From ${title}`} />}
      <div className="ticket-body">
        <div className={`ticket-main ${isTall ? "is-tall" : ""}`}>
          {!isTall && shown && <img className="ticket-photo" src={shown.url} alt={`From ${title}`} />}
          <div className="stack gap-2 grow">
            <p className="ticket-title">{title}</p>
            <div className="ticket-kind">
              {kind && kind !== title && <p className="in-pen">{kind}</p>}
              {rating && <Marks {...rating} />}
            </div>
            {top.map(({ id }) => before[id] && <div key={id}>{before[id]}</div>)}
          </div>
        </div>
        {facts.length > 0 && (
          <dl className="ticket-facts">
            {facts.map(({ id, title: asked, kind: asks }) => (
              <div key={id} className={asks === "longText" || asks === "agreement" || id in before ? "is-long" : ""}>
                <dt>{asked}</dt>
                <dd>{joinWords(answers[id]) || <span className="muted">No answer</span>}</dd>
                {before[id] && <dd>{before[id]}</dd>}
              </div>
            ))}
          </dl>
        )}
        <TicketFiles content={content} answers={answers} files={files} without={photo} />
        {fileQuestions.map(({ id }) => before[id] && <div key={id}>{before[id]}</div>)}
      </div>
    </article>
  )
}
