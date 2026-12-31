import { Clock3Icon } from "lucide-react"
import { openNow, type OpeningHours } from "./openingHours"

interface OpenBadgeProps {
  hours: OpeningHours
  now: Date
}

/** Whether a building is open, over its photo. */
export function OpenBadge({ hours, now }: OpenBadgeProps) {
  const { isOpen, words } = openNow(hours, now)
  return (
    <span className="open-badge" data-open={isOpen || undefined}>
      <Clock3Icon aria-hidden="true" />
      {words}
    </span>
  )
}
