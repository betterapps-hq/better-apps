import type { AppPresenceTypes, Person, PresenceState } from "@better-apps/presence/react"
import type { CSSProperties } from "react"
import type { App } from "./better-apps.server"

export type InvoiceTypes = AppPresenceTypes<App>["invoice"]
export type Someone = Person<InvoiceTypes["sharedMetadata"]>

const colors = ["#b4235a", "#1d5fbf", "#0f766e", "#a14a00", "#6d3fc4", "#3f6212"]

/** Someone's own color, the same on every page. */
export function colorOf({ id }: Pick<Someone, "id">): CSSProperties {
  const sum = Array.from(id).reduce((total, letter) => total + letter.charCodeAt(0), 0)
  return { "--person": colors[sum % colors.length] } as CSSProperties
}

/** What to call someone. Guests have no name. */
export const nameOf = ({ name }: Pick<Someone, "name">) => name || "Guest"

const initialsOf = (person: Someone) =>
  nameOf(person)
    .split(" ")
    .map((word) => word.charAt(0))
    .slice(0, 2)
    .join("")

function Face({ person, isMe = false }: { person: Someone; isMe?: boolean }) {
  return (
    <li style={colorOf(person)} data-away={person.status === "away" || undefined}>
      <span className="face" aria-hidden="true">
        {initialsOf(person)}
      </span>
      <span>
        {nameOf(person)}
        {isMe && " (you)"}
        {person.status === "away" && <small> Away</small>}
      </span>
    </li>
  )
}

const problems: Readonly<Record<string, string>> = {
  UNAUTHENTICATED: "Your link shows you the invoice, but not who else is here.",
  FORBIDDEN: "You can see this invoice, but not who else is here.",
  NOT_FOUND: "You can’t see this invoice, so you can’t see who’s here either.",
  LIMIT_EXCEEDED: "Too many people have this open to show who’s here. We’ll keep trying.",
  REPLACED: "This invoice is open in too many of your tabs. Use this one to show who’s here again."
}

function statusOf({ connection, error }: PresenceState<InvoiceTypes>): string | null {
  if (connection === "refused") {
    return problems[error?.code ?? ""] ?? "We can’t show who’s here right now. We’ll keep trying."
  }
  if (connection === "reconnecting") {
    return "Connection lost. Reconnecting…"
  }
  return connection === "connecting" ? "Finding out who’s here…" : null
}

/** Everyone on the invoice, the viewer first. */
export function PeopleHere({ state }: { state: PresenceState<InvoiceTypes> }) {
  const { me, others } = state
  const status = statusOf(state)
  return (
    <section className="here" aria-label="Who’s here">
      {me && (
        <ul>
          <Face person={me} isMe />
          {others.map((person) => (
            <Face key={person.id} person={person} />
          ))}
        </ul>
      )}
      <output>{status}</output>
    </section>
  )
}
