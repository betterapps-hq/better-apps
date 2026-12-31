import { usePreference } from "@buildkitgg/react-preferences"
import { ToggleGroup, ToggleGroupItem } from "@buildkitgg/shadcn"
import { MonitorIcon, SmartphoneIcon } from "lucide-react"
import { useEffect, useRef } from "react"
import { BrowserFrame } from "../components/BrowserFrame"
import { readyQuestions } from "../forms/formContent"
import { preferences } from "../lib/preferences"
import { PhoneFrame } from "./PhoneFrame"
import { PreviewPage } from "./PreviewPage"
import { useFormDraft } from "./useFormDraft"

/** The form as people see it, on a phone or a computer, next to the editor. */
export function PreviewStage({ marked }: { marked: string | undefined }) {
  const { form, draft } = useFormDraft()
  const [view = "phone", setView] = usePreference(preferences, "preview")
  const stage = useRef<HTMLDivElement>(null)

  // A new question isn't there until it has words.
  const isShown = readyQuestions(draft).some(({ id }) => id === marked)

  // Follows the question that's open in the editor.
  useEffect(() => {
    const scroller = stage.current?.querySelector(".page-scroller")
    const question = marked && scroller?.querySelector(`[data-question="${marked}"]`)
    if (scroller && question) {
      const { top, height } = question.getBoundingClientRect()
      const frame = scroller.getBoundingClientRect()
      const middle = top - frame.top - (frame.height - height) / 2
      scroller.scrollBy({ top: middle / (frame.width / scroller.clientWidth), behavior: "smooth" })
    } else if (scroller && marked) {
      scroller.scrollTo({ top: 0 })
    }
  }, [marked, isShown, view])

  return (
    <aside className="side-stage is-only-wide preview-stage" aria-label="How people see it">
      <div className="stage-in" ref={stage}>
        <ToggleGroup
          className="preview-switch"
          aria-label="Shown on"
          value={[view]}
          onValueChange={([picked]) => {
            if (picked === "phone" || picked === "computer") {
              setView(picked)
            }
          }}
        >
          <ToggleGroupItem value="phone">
            <SmartphoneIcon />
            Phone
          </ToggleGroupItem>
          <ToggleGroupItem value="computer">
            <MonitorIcon />
            Computer
          </ToggleGroupItem>
        </ToggleGroup>
        {view === "computer" ? (
          <BrowserFrame address={form.address}>
            <PreviewPage marked={marked} />
          </BrowserFrame>
        ) : (
          <PhoneFrame>
            <PreviewPage marked={marked} />
          </PhoneFrame>
        )}
      </div>
    </aside>
  )
}
