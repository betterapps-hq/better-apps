import { Avatar, AvatarFallback } from "@buildkitgg/shadcn"
import { Face, type FaceSize } from "./Face"
import { nameOf } from "./person"

interface FacesProps {
  people: readonly { userId: string | null; name: string | null; status?: string | null }[]
  /** What the list is, such as "Who’s here". */
  label: string
  size?: FaceSize
  /** The most people shown one by one. */
  most?: number
  /** Whose tab this is. */
  viewerId?: string | undefined
}

/** People as a row of faces. */
export function Faces({ people, label, size = "md", most = 5, viewerId }: FacesProps) {
  const isTooMany = people.length > most
  const shown = isTooMany ? people.slice(0, most - 1) : people
  const rest = isTooMany ? people.slice(most - 1) : []
  return (
    <ul className="faces" aria-label={label}>
      {shown.map((person) => (
        <li key={person.userId}>
          <Face person={person} size={size} />
          <span className="visually-hidden">
            {nameOf(person)}
            {person.userId === viewerId && " (you)"}
            {person.status === "away" && ", away"}
          </span>
        </li>
      ))}
      {rest.length > 0 && (
        <li>
          <Avatar className="face" data-size={size} data-more aria-hidden>
            <AvatarFallback>+{rest.length}</AvatarFallback>
          </Avatar>
          <span className="visually-hidden">{rest.map(nameOf).join(", ")}</span>
        </li>
      )}
    </ul>
  )
}
