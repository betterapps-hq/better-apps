import type { LucideIcon } from "lucide-react"

/** A fact with its icon, such as how long something takes. */
export function Detail({ icon: Icon, children }: { icon: LucideIcon; children: string }) {
  return (
    <span className="detail">
      <Icon aria-hidden="true" />
      {children}
    </span>
  )
}
