// What a page says about the people in it, in words.
import type { PresenceState } from "@better-apps/presence/react"
import type { PageRoomTypes } from "../appTypes"
import { sayWhat } from "./listNames"
import { isMember, type Someone } from "./person"

const problems: Readonly<Record<string, string>> = {
  LIMIT_EXCEEDED: "Too many people are here to show them all",
  REPLACED: "This page is open in too many of your tabs"
}

/** The one thing most worth saying: why people can't be shown, then who's typing, then who's away. */
export function statusOf(
  { connection, error, others }: PresenceState<PageRoomTypes>,
  typing: readonly Pick<Someone, "name">[]
): string | null {
  if (connection === "refused") {
    return problems[error?.code ?? ""] ?? "Can’t show who’s here right now"
  }
  if (typing.length > 0) {
    return sayWhat(typing, "typing")
  }
  const away = others.filter((person) => isMember(person) && person.status === "away")
  return away.length > 0 ? sayWhat(away, "away") : null
}
