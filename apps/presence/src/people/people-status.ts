// What the page says about the people in a letter, in words.
import type { PresenceState } from "@better-apps/presence/react"
import { firstNameOf, type LetterTypes, type Someone } from "./person"

const problems: Readonly<Record<string, string>> = {
  LIMIT_EXCEEDED: "Too many people are here to show them all",
  REPLACED: "This letter is open in too many of your tabs"
}

/** Up to two names, and how many more there are. */
function listOf(people: readonly Someone[]): string {
  const [first, second, ...rest] = people.map(firstNameOf)
  if (rest.length > 0) {
    return `${first}, ${second} and ${rest.length} more`
  }
  return second === undefined ? `${first}` : `${first} and ${second}`
}

const sentence = (people: readonly Someone[], what: string) =>
  `${listOf(people)} ${people.length === 1 ? "is" : "are"} ${what}`

/** The one thing most worth saying: why people can't be shown, then who's typing, then who's away. */
export function statusOf(
  { connection, error, others }: PresenceState<LetterTypes>,
  typing: readonly Someone[]
): string | null {
  if (connection === "refused") {
    return problems[error?.code ?? ""] ?? "Can’t show who’s here right now"
  }
  if (typing.length > 0) {
    return sentence(typing, "typing")
  }
  const away = others.filter(({ status }) => status === "away")
  return away.length > 0 ? sentence(away, "away") : null
}
