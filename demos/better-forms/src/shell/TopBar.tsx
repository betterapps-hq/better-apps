import type { ReactNode } from "react"
import { AccountMenu } from "./AccountMenu"

interface TopBarProps {
  /** What the page is part of. */
  start: ReactNode
  tabs?: ReactNode
  /** What can be done from every tab. */
  end?: ReactNode
  /** Whether a phone's bar has no room for the account, because there's more to do with what's open. */
  isBusy?: boolean
}

/** The bar over every page for people who make forms. On a phone its tabs are at the bottom. */
export function TopBar({ start, tabs, end, isBusy = false }: TopBarProps) {
  return (
    <header className={`top-bar ${isBusy ? "is-busy" : ""}`}>
      <div className="top-start">{start}</div>
      {tabs ?? <span />}
      <div className="top-end">
        {end}
        <AccountMenu />
      </div>
    </header>
  )
}
