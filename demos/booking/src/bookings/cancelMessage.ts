import { formatShortDate } from "../lib/dates"
import { count, firstName, nounOf } from "../lib/words"

interface CancelMessageOptions {
  /** What was booked, such as "Piano lesson". */
  title: string
  /** Who booked it. */
  name: string
  starts: readonly string[]
}

/** What to ask a host before they cancel someone's dates. */
export function cancelMessage({ title, name, starts }: CancelMessageOptions) {
  const noun = nounOf(title)
  const [first] = starts
  const what = starts.length === 1 && first ? `the ${noun} on ${formatShortDate(first)}` : count(starts.length, noun)
  return {
    title: `Cancel ${what}?`,
    description: `We’ll email ${firstName(name)}. The time opens up for other people.`,
    confirmLabel: starts.length === 1 ? `Cancel ${noun}` : `Cancel ${noun}s`,
    cancelLabel: "Keep it"
  }
}
