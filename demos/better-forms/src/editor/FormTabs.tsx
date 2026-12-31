import { usePreference } from "@buildkitgg/react-preferences"
import { Link } from "@tanstack/react-router"
import { InboxIcon, LayersIcon, ListIcon, QrCodeIcon } from "lucide-react"
import { countMissing, notArrived } from "../copies/troubleWords"
import { useTroubles } from "../copies/useTroubles"
import { preferences } from "../lib/preferences"
import { useViewer } from "../session/useViewer"
import { TabIcon } from "../shell/TabIcon"
import { useFormDraft } from "./useFormDraft"

/** What there is to a form: its questions, where it's shared, what people answered and who else gets that. */
export function FormTabs() {
  const { id: formId, answers } = useFormDraft().form
  const [view = "list"] = usePreference(preferences, "answersView")
  const { isManager } = useViewer()
  const missing = countMissing(useTroubles())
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
      {isManager && (
        <Link to="/forms/$formId/copies" params={{ formId }} className="tab">
          <TabIcon icon={LayersIcon} />
          Copies{" "}
          {missing.amount > 0 && (
            <span className="tab-missing">
              <span aria-hidden="true">{missing.words}</span>
              <span className="visually-hidden">{notArrived(missing.words)}</span>
            </span>
          )}
        </Link>
      )}
    </nav>
  )
}
