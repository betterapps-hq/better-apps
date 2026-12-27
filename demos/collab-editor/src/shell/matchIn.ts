import type { PageSummary } from "../pages/page"

/** The most characters of a line shown before what was searched for. */
const before = 24

/**
 * The line of a page to show for a search: the one with the words in it, or its first when they're in the title. `null`
 * when the page doesn't have them.
 */
export function matchIn({ title, words }: Pick<PageSummary, "title" | "words">, query: string): string | null {
  const wanted = query.trim().toLowerCase()
  const lines = words.split("\n")
  const line = wanted ? lines.find((each) => each.toLowerCase().includes(wanted)) : undefined
  if (line === undefined) {
    return title.toLowerCase().includes(wanted) ? (lines[0] ?? "") : null
  }
  const start = line.toLowerCase().indexOf(wanted)
  if (start <= before) {
    return line
  }
  // From the first whole word, unless it's all one long word up to what was found.
  const space = line.slice(start - before, start).indexOf(" ")
  return `…${line.slice(start - before + space + 1)}`
}
