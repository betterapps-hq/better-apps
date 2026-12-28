import { Link } from "@tanstack/react-router"
import { CheckIcon } from "lucide-react"
import { ColorCircles } from "../brand/ColorCircles"
import { ExactColor } from "../brand/ExactColor"
import { useViewer } from "../session/useViewer"
import { useFormDraft } from "./useFormDraft"

/** The form's color: the organization's own, which it follows, or one for this form only. */
export function FormColor() {
  const { draft, change } = useFormDraft()
  const { organization, isManager } = useViewer()
  const { color } = draft
  const setColor = (picked: string | null) => change((before) => ({ ...before, color: picked }))
  return (
    <div className="stack gap-3">
      <div className="popover-heading">
        <h3 className="small">Color</h3>
        {isManager && (
          <Link to="/brand" className="text-link small">
            Change your brand
          </Link>
        )}
      </div>
      <button type="button" className="brand-color" aria-pressed={color === null} onClick={() => setColor(null)}>
        <span className="swatch" style={{ background: organization.color }} aria-hidden="true" />
        Your brand color
        {color === null && <CheckIcon className="icon" />}
      </button>
      <p className="muted small">Or one for this form only</p>
      <ColorCircles label="A color for this form only" value={color} without={organization.color} onPick={setColor} />
      <ExactColor value={color ?? organization.color} onPick={setColor} />
      <p className="muted small">Writing stays easy to read on any color.</p>
    </div>
  )
}
