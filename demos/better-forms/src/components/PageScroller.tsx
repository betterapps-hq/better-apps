import type { ReactNode } from "react"

/** The page in a drawn window. Nothing in it can be used, so the page itself takes the focus and the arrow keys scroll it. */
export function PageScroller({ className = "", children }: { className?: string; children: ReactNode }) {
  return (
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- What scrolls has to be reachable from the keyboard.
    <section className={`page-scroller ${className}`} aria-label="The page" tabIndex={0}>
      {children}
    </section>
  )
}
