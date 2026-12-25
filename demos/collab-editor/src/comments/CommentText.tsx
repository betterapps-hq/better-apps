import { firstNameOf } from "../people/person"
import { useSpace } from "../spaces/useSpace"
import { partsOf } from "./commentParts"

interface CommentTextProps {
  body: string
  /** The names the server gave with the comment, by user id. */
  users: Readonly<Record<string, { name: string | null }>>
}

/** What a comment says, with the people it mentions by name. */
export function CommentText({ body, users }: CommentTextProps) {
  const { people } = useSpace()
  return (
    <p className="comment-text">
      {partsOf(body).map((part, index) =>
        typeof part === "string" ? (
          part
        ) : (
          // A comment's parts never move, and someone can be in it twice.
          <span key={index} className="mention">
            @{firstNameOf(people.find(({ id }) => id === part.userId) ?? users[part.userId] ?? { name: null })}
          </span>
        )
      )}
    </p>
  )
}
