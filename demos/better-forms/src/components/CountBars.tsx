import type { CSSProperties, ReactNode } from "react"

export interface CountedRow {
  key: string
  label: ReactNode
  amount: number
}

/** How often each thing came up, as a bar with its number. */
export function CountBars({ rows }: { rows: readonly CountedRow[] }) {
  const highest = Math.max(1, ...rows.map(({ amount }) => amount))
  return (
    <ul className="count-bars">
      {rows.map(({ key, label, amount }) => (
        <li key={key}>
          <span className="count-label">{label}</span>
          <span
            className={`count-bar ${amount === 0 ? "is-empty" : ""}`}
            style={{ "--share": amount / highest } as CSSProperties}
            aria-hidden="true"
          />
          <span className="count-amount">{amount.toLocaleString("en-US")}</span>
        </li>
      ))}
    </ul>
  )
}
