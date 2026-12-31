import { Button } from "@buildkitgg/shadcn"
import { useState } from "react"
import { CountBars } from "../components/CountBars"
import { optionIcons } from "../questions/optionIcons"
import type { Question } from "../questions/question"
import { ChartCard } from "./ChartCard"

interface ChoiceChartProps {
  question: Question
  /** How often each option was picked, by its id. */
  counts: Readonly<Record<string, number>>
}

/** How many choices a chart starts with. */
const shownFirst = 8

/** How often each choice was picked, most first. */
export function ChoiceChart({ question: { title, options }, counts }: ChoiceChartProps) {
  const [isWhole, setWhole] = useState(false)
  const rows = options
    .map(({ id, label, icon }) => {
      const Icon = icon ? optionIcons[icon]?.icon : undefined
      return {
        key: id,
        label: (
          <>
            {Icon && <Icon className="icon" />}
            {label}
          </>
        ),
        amount: counts[id] ?? 0
      }
    })
    .toSorted((one, other) => other.amount - one.amount)
  return (
    <ChartCard title={title}>
      <CountBars rows={isWhole ? rows : rows.slice(0, shownFirst)} />
      {rows.length > shownFirst && !isWhole && (
        <Button variant="link" className="text-link" onClick={() => setWhole(true)}>
          Show all {rows.length}
        </Button>
      )}
    </ChartCard>
  )
}
