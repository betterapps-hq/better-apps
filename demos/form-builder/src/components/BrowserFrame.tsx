import { HourglassIcon, LockIcon } from "lucide-react"
import type { ReactNode } from "react"
import { shownAddress } from "../lib/addresses"
import { PageScroller } from "./PageScroller"

interface BrowserFrameProps {
  address: string | null
  /** Whether nothing opens at the address yet. */
  isWaiting?: boolean
  /** Whether the window is as narrow as a phone, so the page is drawn large. */
  isNarrow?: boolean
  children: ReactNode
}

/** A browser's window with a page drawn small in it. */
export function BrowserFrame({ address, isWaiting = false, isNarrow = false, children }: BrowserFrameProps) {
  const Sign = isWaiting ? HourglassIcon : LockIcon
  return (
    <div className={`browser-frame ${isNarrow ? "is-narrow" : ""}`}>
      <div className="browser-bar" aria-hidden="true">
        <span className="browser-dots">
          <span />
          <span />
          <span />
        </span>
        <span className="browser-address">
          <Sign />
          <span className="one-line">{address ? shownAddress(address) : "Not published yet"}</span>
        </span>
      </div>
      <div className="browser-screen">
        <PageScroller className="browser-page">{children}</PageScroller>
      </div>
    </div>
  )
}
