import { colorsOf, initialsOf, type Someone } from "./person"

interface AvatarProps {
  person: Someone
}

/** Someone's initials, filled with their color, or only outlined while they're away. */
export function Avatar({ person }: AvatarProps) {
  return (
    <span className="avatar" style={colorsOf(person)} data-away={person.status === "away" || undefined} aria-hidden>
      {initialsOf(person)}
    </span>
  )
}
