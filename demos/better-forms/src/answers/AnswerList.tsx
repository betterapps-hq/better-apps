import { useTroubles } from "../copies/useTroubles"
import { useDates } from "../lib/useDates"
import { useIsNarrow } from "../lib/useIsNarrow"
import { useNow } from "../lib/useNow"
import type { ResponseDetails } from "../server/responses.server"
import { AnswerRow } from "./AnswerRow"

interface AnswerListProps {
  answers: readonly ResponseDetails[]
  /** The one that's open next to them. */
  openId: string | undefined
}

/** Answers by day, newest first. */
export function AnswerList({ answers, openId }: AnswerListProps) {
  const dates = useDates()
  const now = useNow()
  // On a phone the open one takes the list's place, so none of these is.
  const isNarrow = useIsNarrow()
  const missing = new Set(useTroubles().flatMap((trouble) => trouble.missing.map(({ responseId }) => responseId)))
  const days = Map.groupBy(answers, ({ createdAt }) => dates.dayKey(createdAt))
  return (
    <div className="answer-list card">
      {[...days].map(([day, sent]) => (
        <section key={day} aria-labelledby={`day-${day}`}>
          <h2 id={`day-${day}`} className="answer-day">
            {dates.fullHeading(sent[0]!.createdAt, now)}
          </h2>
          <ul>
            {sent.map((answer) => (
              <li key={answer.id}>
                <AnswerRow
                  answer={answer}
                  isOpen={!isNarrow && answer.id === openId}
                  isCopyMissing={missing.has(answer.id)}
                />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}
