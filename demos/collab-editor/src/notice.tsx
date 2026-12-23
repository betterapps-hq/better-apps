import { Link } from "@tanstack/react-router"
import type { ReactNode } from "react"

interface NoticeProps {
  title: string
  children?: ReactNode
}

/** A page that says why there's no letter to show. */
export function Notice({ title, children }: NoticeProps) {
  return (
    <main className="notice">
      <h1>{title}</h1>
      {children}
      <Link to="/">See all letters</Link>
    </main>
  )
}
