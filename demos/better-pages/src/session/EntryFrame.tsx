import type { ReactNode } from "react"
import { BrandMark } from "../components/BrandMark"
import { ThemeSwitch } from "../components/ThemeSwitch"

interface EntryFrameProps {
  title: string
  about: string
  children: ReactNode
  /** The page an invite link leads to, on a sheet beside the form, or on a phone as a card under it. */
  sheet?: ReactNode
}

/** The way in: a form, with the page behind an invite link beside it. */
export function EntryFrame({ title, about, children, sheet }: EntryFrameProps) {
  return (
    <div className="entry" data-with-sheet={sheet ? true : undefined}>
      <main id="main" tabIndex={-1} className="entry-form">
        <p className="brand">
          <BrandMark />
          Better Pages
        </p>
        <div className="entry-body">
          {/* It changes when an email is on its way, without a new page to say so. */}
          <header aria-live="polite">
            <h1>{title}</h1>
            <p>{about}</p>
          </header>
          {children}
        </div>
        <ThemeSwitch />
      </main>
      {sheet && (
        <aside className="entry-desk" aria-label="A page in this space">
          <div className="entry-sheet">{sheet}</div>
        </aside>
      )}
    </div>
  )
}
