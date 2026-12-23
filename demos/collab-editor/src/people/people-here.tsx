import { Avatar } from "./avatar"
import { nameOf, type Someone } from "./person"

interface PeopleHereProps {
  me: Someone | null
  others: readonly Someone[]
}

/** The most people shown one by one. */
const most = 5

/** Everyone who has the letter open, the viewer first. */
export function PeopleHere({ me, others }: PeopleHereProps) {
  const shown = others.slice(0, most)
  const rest = others.slice(most)
  return (
    <ul className="people" aria-label="Who’s here">
      {me && (
        <li>
          <Avatar person={me} />
          <span className="visually-hidden">{nameOf(me)} (you)</span>
        </li>
      )}
      {shown.map((person) => (
        <li key={person.id}>
          <Avatar person={person} />
          <span className="visually-hidden">
            {nameOf(person)}
            {person.status === "away" && ", away"}
          </span>
        </li>
      ))}
      {rest.length > 0 && (
        <li>
          <span className="avatar more" aria-hidden>
            +{rest.length}
          </span>
          <span className="visually-hidden">{rest.map(nameOf).join(", ")}</span>
        </li>
      )}
    </ul>
  )
}
