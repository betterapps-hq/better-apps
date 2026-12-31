import type { ReactNode } from "react"
import { BrandMark } from "./BrandMark"

interface PlainPageProps {
  title: string
  children: ReactNode
}

/** A page that's only there to be read. */
export function PlainPage({ title, children }: PlainPageProps) {
  return (
    <div className="plain-page">
      <header className="row gap-3">
        <BrandMark />
        <strong>Better Forms</strong>
      </header>
      <main id="main" className="plain-words">
        <h1 className="page-title">{title}</h1>
        {children}
      </main>
    </div>
  )
}
