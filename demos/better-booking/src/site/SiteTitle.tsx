import type { ReactNode } from "react"

/** A booking page's title and what it's about. */
export function SiteTitle({ title, about }: { title: string; about: ReactNode }) {
  return (
    <header className="site-title">
      <h1>{title}</h1>
      <p>{about}</p>
    </header>
  )
}
