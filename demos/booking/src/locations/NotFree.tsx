import { TriangleAlertIcon } from "lucide-react"
import { TheRoom } from "./roomNames"
import type { InTheWay } from "./roomUse"

/** Says that a room isn't free at the time someone picked, and why. They can go on, since it's their building. */
export function NotFree({ room, reason: { isClosed, words } }: { room: { name: string }; reason: InTheWay }) {
  return (
    <output className="plan-notice plan-notice-title">
      <span className="plan-mark">
        <TriangleAlertIcon aria-hidden="true" />
      </span>
      <span className="plan-words">
        <strong>{TheRoom(room)} isn’t free then</strong>
        <span className="muted">
          {words}.{!isClosed && " Both would be in it."}
        </span>
      </span>
    </output>
  )
}
