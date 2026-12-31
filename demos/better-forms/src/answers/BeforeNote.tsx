import { HistoryIcon } from "lucide-react"
import { useDates } from "../lib/useDates"
import type { AnswerChange } from "../server/responses.server"

interface BeforeNoteProps {
  change: AnswerChange
  /** When the whole answer was sent. */
  sentAt: Date
}

/** What an answer was, and until when. */
export function BeforeNote({ change: { before, changedAt }, sentAt }: BeforeNoteProps) {
  const dates = useDates()
  const when = dates.isSameDay(changedAt, sentAt) ? dates.time(changedAt) : dates.moment(changedAt)
  return (
    <p className="was">
      <HistoryIcon className="icon" />
      <span>
        Before {when}: {before || "no answer"}
      </span>
    </p>
  )
}
