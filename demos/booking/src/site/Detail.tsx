import type { LucideIcon } from "lucide-react"
import { MapPinIcon, PhoneIcon, VideoIcon } from "lucide-react"

/** A fact with its icon, such as how long something takes. */
export function Detail({ icon: Icon, children }: { icon: LucideIcon; children: string }) {
  return (
    <span className="detail">
      <Icon aria-hidden="true" />
      {children}
    </span>
  )
}

/** The icon for a place: a phone, a camera or a pin. */
export function placeIcon(location: string): LucideIcon {
  if (/phone/i.test(location)) {
    return PhoneIcon
  }
  return /video|call$/i.test(location) ? VideoIcon : MapPinIcon
}
