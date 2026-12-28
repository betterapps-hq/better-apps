import { ChevronRightIcon, PlusIcon, StarIcon } from "lucide-react"
import { formColors } from "../brand/formColors"
import { Logo } from "../components/Logo"
import { markSteps } from "../components/Marks"
import type { Question } from "../questions/question"
import { useViewer } from "../session/useViewer"
import type { FormContent } from "./formContent"

interface TemplateSheetProps {
  label: string
  about: string
  content: FormContent
  onPick: () => void
}

/** A form to start from, drawn as a sheet with its questions on it. */
export function TemplateSheet({ label, about, content, onPick }: TemplateSheetProps) {
  const { organization } = useViewer()
  const questions = content.questions.filter(({ title }) => title)
  return (
    <button type="button" className="template" style={formColors(organization.color)} onClick={onPick}>
      <span className="template-picture" aria-hidden="true">
        <span className="template-sheet pad paper">
          <span className="template-head">
            <Logo name={organization.name} logoUrl={organization.logoUrl} />
            <span className={content.name ? "" : "is-missing"}>{content.name || "Give it a name"}</span>
          </span>
          <span className="template-body">
            {questions.length > 0 ? (
              questions.map((question) => <TemplateQuestion key={question.id} {...question} />)
            ) : (
              <PlusIcon className="template-plus" />
            )}
          </span>
        </span>
      </span>
      <span className="stack grow">
        <strong>{label}</strong>
        <span className="muted small">{about}</span>
      </span>
      <ChevronRightIcon className="icon muted only-phone" />
    </button>
  )
}

function TemplateQuestion({ kind, title, options }: Question) {
  if (kind === "agreement") {
    return (
      <span className="template-agreement">
        <span className="template-tick" />
        {title}
      </span>
    )
  }
  return (
    <span className="template-question">
      {title}
      {kind === "rating" && (
        <span className="row">
          {markSteps.map((step) => (
            <StarIcon key={step} />
          ))}
        </span>
      )}
      {kind === "oneChoice" &&
        options.map((option) => (
          <span key={option.id} className="template-option">
            <span className="template-round" />
            {option.label}
          </span>
        ))}
      {(kind === "shortText" || kind === "email") && <span className="template-box" />}
      {kind === "longText" && <span className="template-box is-tall" />}
    </span>
  )
}
