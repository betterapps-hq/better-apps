import type { CSSProperties } from "react"
import type { Question } from "../questions/question"
import { ChartCard } from "./ChartCard"

interface AgreementChartProps {
  question: Question
  agreed: number
  /** How many answered the form. */
  all: number
}

/** How many said yes to something they didn't have to. */
export function AgreementChart({ question: { title }, agreed, all }: AgreementChartProps) {
  return (
    <ChartCard title={title}>
      <p className="chart-agreed">
        <strong>{agreed.toLocaleString("en-US")}</strong> of {all.toLocaleString("en-US")} said yes
      </p>
      <span
        className="chart-part"
        style={{ "--share": agreed / Math.max(all, 1) } as CSSProperties}
        aria-hidden="true"
      />
    </ChartCard>
  )
}
