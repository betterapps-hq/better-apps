import { Link } from "@tanstack/react-router"
import { ChevronRightIcon, Clock3Icon } from "lucide-react"
import { describeClosed, openNow, type OpeningHours } from "./openingHours"

interface OpenNoticeProps {
  hours: OpeningHours
  now: Date
}

/** Whether a building is open, on a phone, where its hours are at the end of the page. */
export function OpenNotice({ hours, now }: OpenNoticeProps) {
  return (
    <Link to="." hash="hours" className="open-notice phone-only">
      <Clock3Icon aria-hidden="true" />
      <span className="grow">
        <strong>{openNow(hours, now).words}</strong>
        <span>{describeClosed(hours, now)}</span>
      </span>
      <ChevronRightIcon aria-hidden="true" />
    </Link>
  )
}
