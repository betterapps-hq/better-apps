import { useId, type ReactNode } from "react"

interface ChartCardProps {
  title: ReactNode
  /** Beside the title, such as an average. */
  note?: ReactNode
  className?: string
  children: ReactNode
}

/** One chart, under what it's about. */
export function ChartCard({ title, note, className = "", children }: ChartCardProps) {
  const id = useId()
  return (
    <section className={`chart-card card ${className}`} aria-labelledby={id}>
      <header className="chart-heading">
        <h2 id={id}>{title}</h2>
        {note}
      </header>
      {children}
    </section>
  )
}
