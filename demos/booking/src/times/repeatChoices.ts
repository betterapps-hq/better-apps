import type { ChoiceItem } from "../components/Choice"

/** How often someone can book: once, or weekly for as many weeks as they're allowed. */
export function repeatChoices(maxOccurrences: number): ChoiceItem<string>[] {
  const weekly = [2, 3, 4, 6, 8, 10, 12, 16, 20, 26, 52].filter((weeks) => weeks < maxOccurrences)
  const all = maxOccurrences > 1 ? [...weekly, maxOccurrences] : []
  return [
    { value: "1", label: "Once" },
    ...all.map((weeks) => ({ value: String(weeks), label: `Weekly, ${weeks} times` }))
  ]
}
