import type { ReactNode } from "react"
import { When } from "../components/When"
import { whenAt } from "../lib/when"
import { Face } from "../people/Face"
import { firstNameOf } from "../people/person"
import type { CommentAuthor } from "./useAuthorOf"

interface AuthorLineProps {
  author: CommentAuthor
  at: Date | string
  isEdited?: boolean
  /** What can be done with the comment. */
  children?: ReactNode
}

/** Who said something, and when. */
export function AuthorLine({ author, at, isEdited = false, children }: AuthorLineProps) {
  return (
    <header className="author-line">
      <Face person={author} size="sm" />
      <strong>{firstNameOf(author)}</strong>
      {author.isGuest && <span className="guest-label">Guest</span>}
      <span className="author-when">
        <When at={at} say={whenAt} />
        {isEdited && ", edited"}
      </span>
      {children}
    </header>
  )
}
