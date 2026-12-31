import { buttonVariants } from "@buildkitgg/shadcn"
import { Link } from "@tanstack/react-router"
import { ListIcon, QrCodeIcon } from "lucide-react"
import { readyQuestions } from "../forms/formContent"
import type { FormDetails } from "../server/forms.server"

/** What brings the first answer. */
const whatHelps: Record<FormDetails["status"], string> = {
  draft: "Publish the form and share it. Answers show up here as soon as someone sends one.",
  open: "Share the form, and they show up here as soon as someone sends one.",
  closed: "The form is closed. Open it again on the Share page, and answers show up here."
}

/** The page before anyone answered, with where the first answer will be. */
export function NoAnswers({ form }: { form: FormDetails }) {
  const { id: formId, status, address, draft, published } = form
  const { name, questions } = published ?? draft
  return (
    <div className="sides">
      <main id="main" className="side-work no-answers" tabIndex={-1}>
        <div className="nothing">
          <h1 className="page-title">No answers yet</h1>
          <p>{whatHelps[status]}</p>
          <div className="row row-wrap gap-3">
            {status === "draft" ? (
              <Link to="/forms/$formId/questions" params={{ formId }} className={buttonVariants()}>
                <ListIcon />
                Back to the questions
              </Link>
            ) : (
              <Link to="/forms/$formId/share" params={{ formId }} className={buttonVariants()}>
                <QrCodeIcon />
                Share the form
              </Link>
            )}
            {status === "open" && address && (
              <a
                className={buttonVariants({ variant: "outline", className: "button-line" })}
                href={address}
                target="_blank"
                rel="noreferrer"
              >
                Answer it yourself
              </a>
            )}
          </div>
        </div>
      </main>
      <aside className="side-stage first-ticket" aria-hidden="true">
        <div className="ticket paper">
          <div className="ticket-top">
            <span className="ticket-number">No. 1</span>
            <span className="one-line">{name || "Untitled form"}</span>
          </div>
          <div className="ticket-body">
            {readyQuestions({ questions })
              .slice(0, 6)
              .map(({ id, title }) => (
                <p key={id} className="empty-line one-line">
                  {title}
                </p>
              ))}
            <p className="in-pen first-ticket-note">Your first answer goes here.</p>
          </div>
        </div>
      </aside>
    </div>
  )
}
