import type { LucideIcon } from "lucide-react"

/** A tab's picture, which only a phone shows. */
export function TabIcon({ icon: Icon }: { icon: LucideIcon }) {
  return (
    <span className="tab-icon" aria-hidden="true">
      <Icon />
    </span>
  )
}
