import { Link } from "@tanstack/react-router"
import { CircleAlertIcon, PencilIcon } from "lucide-react"
import { MiniForm } from "../components/MiniForm"
import { StatusPill } from "../components/StatusPill"
import { describeTroubles } from "../copies/troubleWords"
import { FormMenu } from "../forms/FormMenu"
import { shownAddress } from "../lib/addresses"
import { count } from "../lib/words"
import type { CopyTrouble } from "../server/copies.server"
import type { FormSummary } from "../server/forms.server"
import { FormNumbers } from "./FormNumbers"
import { FormRecent } from "./FormRecent"

interface FormRowProps {
  form: FormSummary
  /** The apps that miss copies of its answers, or that are off. */
  troubles: readonly CopyTrouble[]
}

/** One of the organization's forms, with how many answered it. */
export function FormRow({ form, troubles }: FormRowProps) {
  const { id, name, status, address, answers, changes } = form
  const title = name || "Untitled form"
  return (
    <li className="form-row card">
      <span className="form-row-picture">
        <MiniForm {...form} />
      </span>
      <div className="form-row-words">
        <div className="form-row-name">
          <Link
            to={answers > 0 ? "/forms/$formId/answers" : "/forms/$formId/questions"}
            params={{ formId: id }}
            className="form-row-link"
          >
            {title}
          </Link>
          <span className="row gap-2">
            <StatusPill status={status} />
            <FormRecent form={form} className="only-phone" />
          </span>
        </div>
        <span className="muted small one-line form-row-address">
          {address ? shownAddress(address) : "Only your team sees it"}
        </span>
        {(troubles.length > 0 || changes > 0) && (
          <span className="form-row-notes">
            {troubles.length > 0 && (
              <span className="form-row-note is-bad">
                <CircleAlertIcon className="icon" />
                {describeTroubles(troubles)}
              </span>
            )}
            {changes > 0 && (
              <span className="form-row-note">
                <PencilIcon className="icon" />
                {count(changes, "change isn’t", "changes aren’t")} published
              </span>
            )}
          </span>
        )}
      </div>
      <FormNumbers form={form} />
      {/* On a phone it's on the form's own page. */}
      <span className="form-row-menu only-computer">
        <FormMenu form={form} />
      </span>
    </li>
  )
}
