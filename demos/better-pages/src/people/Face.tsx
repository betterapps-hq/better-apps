import { Avatar, AvatarFallback } from "@buildkitgg/shadcn"
import { styleOf, type Ink } from "./inks"
import { initialsOf } from "./person"
import { useInkOf } from "./useInkOf"

export type FaceSize = "lg" | "md" | "sm" | "xs" | "tiny"

interface FaceProps {
  person: { userId: string | null; name: string | null; status?: string | null }
  size?: FaceSize
  /** Their color, for people who aren't in the space that's open. */
  ink?: Ink
}

/**
 * Someone's initials on the color they write in, or only outlined while they're away. Their name has to be beside it,
 * since screen readers skip it.
 */
export function Face({ person, size = "md", ink }: FaceProps) {
  const inkOf = useInkOf()
  return (
    <Avatar
      className="face"
      data-size={size}
      data-away={person.status === "away" || undefined}
      style={styleOf(ink ?? inkOf(person.userId))}
      aria-hidden
    >
      <AvatarFallback>{initialsOf(person)}</AvatarFallback>
    </Avatar>
  )
}
