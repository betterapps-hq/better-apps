import { useThread } from "@better-apps/comments/react"
import type { CommentTypes } from "../appTypes"
import { AuthorLine } from "./AuthorLine"
import { CommentText } from "./CommentText"
import { useAuthorOf } from "./useAuthorOf"
import { wordsOf, type Thread } from "./usePageComments"

interface ThreadRowProps {
  thread: Thread
  onOpen(): void
}

/** A thread that isn't open: who started it, what they said, and how many replied. */
export function ThreadRow({ thread, onOpen }: ThreadRowProps) {
  const { comments, users } = useThread<CommentTypes>(thread.id)
  const authorOf = useAuthorOf(users)
  const [first] = comments
  if (!first) {
    return <div className="thread-row quiet">Loading…</div>
  }
  // Deleted comments don't count, and the first one stays in its place after it's deleted.
  const replies = thread.commentCount - (first.deletedAt ? 0 : 1)
  return (
    <article className="thread-row">
      <AuthorLine author={authorOf(first)} at={first.createdAt} />
      {first.deletedAt ? (
        <p className="quiet">This comment was deleted.</p>
      ) : (
        <CommentText body={first.body as string} users={users} />
      )}
      {replies > 0 && (
        <span className="thread-replies">
          {replies} {replies === 1 ? "reply" : "replies"}
        </span>
      )}
      {/* Over the whole row, so a press anywhere on it opens it. */}
      <button type="button" className="thread-open" onClick={onOpen}>
        <span className="visually-hidden">Open the thread about “{wordsOf(thread)?.quote ?? "this page"}”</span>
      </button>
    </article>
  )
}
