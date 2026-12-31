import { Link } from "@tanstack/react-router"
import { MiniForm } from "../components/MiniForm"
import { useDates } from "../lib/useDates"
import { useNow } from "../lib/useNow"
import type { FormSummary } from "../server/forms.server"
import type { LatestAnswer } from "../server/responses.server"

interface LatestAnswersProps {
  latest: readonly LatestAnswer[]
  forms: readonly FormSummary[]
}

/** What came in last, to any form, by day. */
export function LatestAnswers({ latest, forms }: LatestAnswersProps) {
  const dates = useDates()
  const now = useNow()
  const days = Map.groupBy(latest, ({ createdAt }) => dates.heading(createdAt, now))
  return (
    <section className="latest" aria-labelledby="latest">
      <h2 id="latest" className="stage-heading">
        Latest answers
      </h2>
      {[...days].map(([day, answers]) => (
        <div key={day} className="latest-day">
          <h3 className={day === "Today" ? "visually-hidden" : "latest-heading"}>{day}</h3>
          <ul>
            {answers.map((answer) => (
              <li key={answer.id}>
                <AnswerSlip answer={answer} form={forms.find(({ id }) => id === answer.formId)} />
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  )
}

interface AnswerSlipProps {
  answer: LatestAnswer
  form: FormSummary | undefined
}

function AnswerSlip({ answer, form }: AnswerSlipProps) {
  const dates = useDates()
  const { summary, photoUrl, changedAt, createdAt, formId, formName } = answer
  return (
    <Link to="/forms/$formId/answers" params={{ formId }} search={{ answer: answer.id }} className="slip paper">
      {photoUrl ? (
        <img className="slip-photo" src={photoUrl} alt="" loading="lazy" />
      ) : (
        <span className="slip-photo is-form">{form && <MiniForm {...form} />}</span>
      )}
      <span className="slip-words">
        <span className="slip-title">
          <span className="in-pen">{summary.title}</span>
          {changedAt && <span className="pill is-yellow">Changed</span>}
        </span>
        {(summary.name ?? summary.preview) && <span className="one-line">{summary.name ?? summary.preview}</span>}
        <span className="muted small one-line">
          {formName}, {dates.time(createdAt)}
        </span>
      </span>
    </Link>
  )
}
