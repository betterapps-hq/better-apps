import type { FormSummary } from "../server/forms.server"

interface FormRecentProps {
  form: FormSummary
  className: string
}

/** How many answers an open form got lately, if any. */
export function FormRecent({ form: { status, answersToday, answersThisWeek }, className }: FormRecentProps) {
  if (status !== "open" || answersThisWeek === 0) {
    return null
  }
  return (
    <span className={`form-row-new small ${className}`}>
      {answersToday > 0 ? `${answersToday} today` : `${answersThisWeek} this week`}
    </span>
  )
}
