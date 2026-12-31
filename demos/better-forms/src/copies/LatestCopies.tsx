import { FileTextIcon, WebhookIcon } from "lucide-react"
import { joinWords } from "../answers/words"
import { Marks } from "../components/Marks"
import type { DatesIn } from "../lib/dates"
import { useDates } from "../lib/useDates"
import { useNow } from "../lib/useNow"
import { joinNames } from "../lib/words"
import { hasOptions } from "../questions/question"
import type { AnswerCopy } from "../server/copies.server"
import type { ResponseDetails } from "../server/responses.server"

/** Whether an answer's copies are where they should be. */
export function describeCopies(copies: readonly AnswerCopy[], dates: DatesIn, now: Date): string {
  const missing = copies.filter(({ state }) => state === "missing")
  const isOne = copies.length === 1
  if (copies.length === 0) {
    return "Only your team has it."
  }
  if (missing.length > 0) {
    return `${joinNames(missing.map(({ name }) => name))} ${missing.length === 1 ? "doesn’t" : "don’t"} have it yet.`
  }
  if (copies.some(({ state }) => state === "sending")) {
    return isOne ? "Its copy is on its way." : "Its copies are on their way."
  }
  const last = copies.flatMap(({ arrivedAt }) => arrivedAt ?? []).reduce((one, other) => (one > other ? one : other))
  const time = dates.time(last)
  const moment = dates.isSameDay(last, now) ? `at ${time}` : `on ${dates.day(last)} at ${time}`
  return `${isOne ? "Its copy" : "All its copies"} arrived ${moment}.`
}

interface LatestCopiesProps {
  latest: ResponseDetails | null
  copies: readonly AnswerCopy[]
}

/** The latest answer with its copies under it, as on a carbon-copy pad. */
export function LatestCopies({ latest, copies }: LatestCopiesProps) {
  const dates = useDates()
  const now = useNow()
  if (!latest) {
    return (
      <aside className="side-stage is-only-wide" aria-labelledby="latest">
        <h2 id="latest" className="stage-heading">
          No answers yet
        </h2>
        <p>The first one shows here, with everyone who got a copy.</p>
      </aside>
    )
  }
  const { number, summary, content, answers, files } = latest
  const { title, preview, rating, photo } = summary
  const picked = content.questions.find(({ id, kind }) => hasOptions(kind) && answers[id]?.length)
  const kind = joinWords(picked && answers[picked.id])
  const shown = photo ? files[photo] : undefined
  const about = preview === kind ? null : preview
  return (
    <aside className="side-stage is-only-wide" aria-labelledby="latest">
      <h2 id="latest" className="stage-heading">
        The latest answer
      </h2>
      <p>{describeCopies(copies, dates, now)}</p>
      <div className={`latest-pad ${copies.length > 0 ? "has-copies" : ""}`}>
        <article className="ticket paper" aria-label={`Answer ${number}`}>
          <header className="ticket-top">
            <span className="row gap-2">
              <FileTextIcon className="icon" />
              You keep this one
            </span>
            <span className="ticket-number">No. {number}</span>
          </header>
          {shown && <img className="ticket-cover" src={shown.url} alt={`From ${title}`} />}
          <div className="ticket-body">
            <p className="ticket-title">{title}</p>
            {(rating || (kind && kind !== title)) && (
              <div className="row gap-3">
                {kind && kind !== title && <span className="in-pen">{kind}</span>}
                {rating && <Marks {...rating} />}
              </div>
            )}
            {about && <p className="in-pen latest-about">{about}</p>}
          </div>
        </article>
        {copies.length > 0 && (
          <div className="latest-copy">
            <p className="latest-copy-names">
              <WebhookIcon className="icon" />
              <span className="one-line">{joinNames(copies.map(({ name }) => name))}</span>
            </p>
            <p className="one-line" aria-hidden="true">
              {about ?? title}
            </p>
          </div>
        )}
      </div>
    </aside>
  )
}
