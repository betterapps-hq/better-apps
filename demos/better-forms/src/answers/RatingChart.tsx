import { CountBars } from "../components/CountBars"
import { Marks, markSteps } from "../components/Marks"
import type { Question } from "../questions/question"
import { ChartCard } from "./ChartCard"

interface RatingChartProps {
  question: Question
  /** How often each rating was given, from 1 to 5. */
  counts: Readonly<Record<string, number>>
}

/** How often each rating was given, and what that comes to. */
export function RatingChart({ question: { title, shape }, counts }: RatingChartProps) {
  const rows = markSteps.toReversed().map((value) => ({ value, amount: counts[value] ?? 0 }))
  const all = rows.reduce((sum, { amount }) => sum + amount, 0)
  const average = rows.reduce((sum, { value, amount }) => sum + value * amount, 0) / Math.max(all, 1)
  return (
    <ChartCard
      title={title}
      note={
        <p className="chart-average">
          <strong>{average.toFixed(1)}</strong> average
        </p>
      }
    >
      <CountBars
        rows={rows.map(({ value, amount }) => ({
          key: String(value),
          label: <Marks value={value} shape={shape} />,
          amount
        }))}
      />
    </ChartCard>
  )
}
