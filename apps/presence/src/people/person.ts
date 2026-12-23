// How someone in a letter is shown: their name, their initials and their color.
import type { AppPresenceTypes, Person } from "@better-apps/presence/react"
import type { CSSProperties } from "react"
import type { App } from "../better-apps.server"
import { people } from "../demo"

export type LetterTypes = AppPresenceTypes<App>["letter"]
export type Someone = Person<LetterTypes["sharedMetadata"]>
type Known = Pick<Someone, "id" | "userId">

/** What to call someone. Guests have no name. */
export const nameOf = ({ name }: Pick<Someone, "name">) => name || "Guest"

export const firstNameOf = (person: Pick<Someone, "name">) => nameOf(person).split(" ")[0] ?? ""

export const initialsOf = (person: Pick<Someone, "name">) =>
  nameOf(person)
    .split(" ")
    .map((word) => word.charAt(0))
    .slice(0, 2)
    .join("")

const guestInks = ["guest-plum", "guest-olive", "guest-slate"]

/** The name of someone's color in `theme.css`. A guest keeps theirs for as long as they stay. */
function inkOf({ id, userId }: Known): string {
  const known = people.find((person) => person.id === userId)
  const sum = Array.from(id).reduce((total, letter) => total + letter.charCodeAt(0), 0)
  return known?.id ?? guestInks[sum % guestInks.length] ?? "ada"
}

export const colorOf = (person: Known) => `var(--${inkOf(person)})`

/** Someone's color, and the lighter one behind words they've selected, for the styles of what belongs to them. */
export const colorsOf = (person: Known) =>
  ({ "--person": colorOf(person), "--person-tint": `var(--${inkOf(person)}-tint)` }) as CSSProperties
