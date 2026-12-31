import type { ReactNode } from "react"

interface PageHeaderProps {
  title: string
  about?: ReactNode
  /** What to do on the page, at the end of the line. */
  children?: ReactNode
}

export function PageHeader({ title, about, children }: PageHeaderProps) {
  return (
    <header className="page-header">
      <div>
        <h1>{title}</h1>
        {about && <p>{about}</p>}
      </div>
      {children && <div className="row row-wrap">{children}</div>}
    </header>
  )
}
