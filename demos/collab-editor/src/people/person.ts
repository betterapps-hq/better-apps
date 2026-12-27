// How someone is shown: what to call them, and their initials.
import type { Person } from "@better-apps/presence/react"
import type { Caret } from "../roomRules"

/** Someone in a page's or a space's room. */
export interface Someone extends Pick<Person, "id" | "userId" | "name" | "status" | "type"> {
  /** `null` until their tab has shared it. */
  metadata: {
    caret: Caret | null
    /** The number Yjs gives what they write. `null` for someone who only reads. */
    writer: number | null
    isPointing?: boolean
  } | null
}

type Named = { name: string | null }

export const nameOf = ({ name }: Named) => name || "Someone"

export const firstNameOf = (person: Named) => nameOf(person).split(" ")[0] ?? ""

export const initialsOf = (person: Named) =>
  nameOf(person)
    .split(" ")
    .map((word) => word.charAt(0))
    .slice(0, 2)
    .join("")
    .toUpperCase()

/** Whether someone is in the space. Whoever only opened its link can look, and shares nothing. */
export const isMember = ({ type, metadata }: { type: string; metadata: object | null }) =>
  type === "user" && metadata !== null

/** Whether someone is writing in the page they have open, and not only reading it. */
export const isWriting = ({ status, metadata }: Pick<Someone, "status" | "metadata">) =>
  status !== "away" && Boolean(metadata?.caret) && metadata?.writer !== null
