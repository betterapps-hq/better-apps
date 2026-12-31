import { StarIcon } from "lucide-react"
import { formColors } from "../brand/formColors"
import type { Question } from "../questions/question"
import type { FormSummary } from "../server/forms.server"
import { useViewer } from "../session/useViewer"
import { markSteps } from "./Marks"

type MiniFormProps = Pick<FormSummary, "name" | "color" | "coverUrl" | "questions">

/** A form drawn small, with its first questions. It stands beside the form's name, so assistive technology skips it. */
export function MiniForm({ name, color, coverUrl, questions }: MiniFormProps) {
  const { organization } = useViewer()
  return (
    <span className="mini-pad" style={formColors(color ?? organization.color)} aria-hidden="true">
      <span className="mini paper">
        <span className="mini-cover">
          <span className="mini-name">{name || "Untitled form"}</span>
          {coverUrl && <img src={coverUrl} alt="" loading="lazy" />}
        </span>
        <span className="mini-questions">
          {questions.slice(0, coverUrl ? 1 : 2).map((question) => (
            <span key={question.id}>
              <span className="one-line mini-question">{question.title}</span>
              <MiniAnswer {...question} />
            </span>
          ))}
        </span>
      </span>
    </span>
  )
}

function MiniAnswer({ kind }: Question) {
  if (kind === "rating") {
    return (
      <span className="marks">
        {markSteps.map((step) => (
          <StarIcon key={step} />
        ))}
      </span>
    )
  }
  return kind === "oneChoice" || kind === "severalChoices" ? (
    <span className="mini-pair">
      <span className="mini-box" />
      <span className="mini-box" />
    </span>
  ) : (
    <span className="mini-box" />
  )
}
