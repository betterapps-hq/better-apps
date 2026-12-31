import { useDates } from "../lib/useDates"
import { useNow } from "../lib/useNow"
import type { FormSummary } from "../server/forms.server"
import { FormRecent } from "./FormRecent"

/** How many answered a form, or when a draft was last changed. */
export function FormNumbers({ form }: { form: FormSummary }) {
  const { status, answers, countsPeople, closedAt, updatedAt } = form
  const dates = useDates()
  const now = useNow()
  if (status === "draft") {
    return <span className="form-row-numbers muted small only-computer">Changed {dates.ago(updatedAt, now)}</span>
  }
  const [one, many] = countsPeople ? ["person", "people"] : ["answer", "answers"]
  return (
    <span className="form-row-numbers">
      <span>
        <strong className="form-row-count">{answers.toLocaleString("en-US")}</strong> {answers === 1 ? one : many}
      </span>
      {closedAt ? (
        <span className="muted small only-computer">Closed {dates.shortDay(closedAt)}</span>
      ) : (
        <FormRecent form={form} className="only-computer" />
      )}
    </span>
  )
}
