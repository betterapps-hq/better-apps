import { BatteryFullIcon, SignalIcon, WifiIcon } from "lucide-react"
import type { ReactNode } from "react"
import { formColors } from "../brand/formColors"
import { PageScroller } from "../components/PageScroller"
import { useViewer } from "../session/useViewer"
import { useFormDraft } from "./useFormDraft"

/** A phone with a page on it. */
export function PhoneFrame({ children }: { children: ReactNode }) {
  const { draft } = useFormDraft()
  const { organization } = useViewer()
  return (
    <div className="phone-frame" style={formColors(draft.color ?? organization.color)}>
      <div className="phone-screen">
        <div className="phone-status" aria-hidden="true">
          <span>9:41</span>
          <span className="phone-signs">
            <SignalIcon />
            <WifiIcon />
            <BatteryFullIcon />
          </span>
        </div>
        <PageScroller>{children}</PageScroller>
      </div>
    </div>
  )
}
