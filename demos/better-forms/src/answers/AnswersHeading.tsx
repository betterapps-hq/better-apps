import type { ReactNode } from "react"
import { count } from "../lib/words"
import type { FormDetails } from "../server/forms.server"
import { ViewSwitch } from "./ViewSwitch"

interface AnswersHeadingProps {
  form: Pick<FormDetails, "id" | "answers" | "answersToday">
  /** How many match what someone searches for. */
  found?: number | undefined
  /** What goes between the title and the views, such as the search. */
  children?: ReactNode
}

/** How many answers there are, and how they're shown. */
export function AnswersHeading({ form, found, children }: AnswersHeadingProps) {
  const all = count(form.answers, "answer")
  return (
    <div className="answers-heading">
      <h1 className="answers-title" aria-live="polite">
        {found === undefined ? all : `${found.toLocaleString("en-US")} of ${all}`}
      </h1>
      {found === undefined && form.answersToday > 0 && <span className="pill is-pen">{form.answersToday} today</span>}
      <div className="answers-tools">
        {children}
        <ViewSwitch formId={form.id} />
      </div>
    </div>
  )
}
