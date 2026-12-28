import { usePreference } from "@buildkitgg/react-preferences"
import { Link } from "@tanstack/react-router"
import { InboxIcon, ListIcon, QrCodeIcon } from "lucide-react"
import { preferences } from "../lib/preferences"
import { TabIcon } from "../shell/TabIcon"
import { useFormDraft } from "./useFormDraft"

/** What there is to a form: its questions, where it's shared, and what people answered. */
export function FormTabs() {
  const { id: formId, answers } = useFormDraft().form
  const [view = "list"] = usePreference(preferences, "answersView")
  return (
    <nav className="tabs" aria-label="This form">
      <Link to="/forms/$formId/questions" params={{ formId }} className="tab">
        <TabIcon icon={ListIcon} />
        Questions
      </Link>
      <Link to="/forms/$formId/share" params={{ formId }} className="tab">
        <TabIcon icon={QrCodeIcon} />
        Share
      </Link>
      <Link
        to="/forms/$formId/answers"
        params={{ formId }}
        search={view === "list" ? {} : { view }}
        activeOptions={{ includeSearch: false }}
        className="tab"
      >
        <TabIcon icon={InboxIcon} />
        Answers {answers > 0 && <span className="tab-count">{answers.toLocaleString("en-US")}</span>}
      </Link>
    </nav>
  )
}
