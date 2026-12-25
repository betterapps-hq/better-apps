import { useReopenThread, useReply, useResolveThread, useThread } from "@better-apps/comments/react"
import { Button } from "@buildkitgg/shadcn"
import { CheckIcon, RotateCcwIcon } from "lucide-react"
import { useEffect, useRef } from "react"
import type { CommentTypes } from "../appTypes"
import { CommentForm } from "./CommentForm"
import { Message } from "./Message"
import { reportRefusal } from "./reportRefusal"
import { wordsOf, type PageComments, type Thread } from "./usePageComments"

interface ThreadCardProps {
  thread: Thread
  comments: PageComments
  /** Whether the threads around it have loaded, so it won't move anymore. */
  areRowsLoaded: boolean
}

/** The thread that's open: the words it's about, everything said, and a reply. */
export function ThreadCard({ thread, comments: { announce, openThread, reload }, areRowsLoaded }: ThreadCardProps) {
  const { comments, users, viewer, state, hasMore, loadMore } = useThread<CommentTypes>(thread.id)
  const { mutate: reply } = useReply()
  const { mutate: resolve } = useResolveThread()
  const { mutate: reopen } = useReopenThread()
  const card = useRef<HTMLElement>(null)
  const isResolved = thread.status === "resolved"
  const quote = wordsOf(thread)?.quote

  useEffect(() => card.current?.focus({ preventScroll: true }), [])

  // A thread opened from the page or a link can be further down the panel, and the threads above it push it further as
  // they load. Once they have, it's in place, and scrolling is up to whoever reads.
  const isInPlace = useRef(false)
  useEffect(() => {
    if (!isInPlace.current) {
      card.current?.scrollIntoView({ block: "nearest" })
      isInPlace.current = areRowsLoaded
    }
  }, [areRowsLoaded])

  async function changeStatus() {
    const { id: threadId } = thread
    // It moves to the other tab at once. Closed first, it goes there without taking the panel along.
    openThread(null)
    const isDone = await (isResolved
      ? reportRefusal("The thread wasn’t reopened", async () => reopen({ threadId }))
      : reportRefusal("The thread wasn’t resolved", async () => resolve({ threadId })))
    if (isDone) {
      reload()
      announce()
    }
  }

  return (
    <article className="thread-card" ref={card} tabIndex={-1} aria-label={`Thread about “${quote ?? "this page"}”`}>
      <header className="thread-header">
        <blockquote>{quote}</blockquote>
        {viewer?.canComment && (
          <Button
            variant="outline"
            size="sm"
            aria-label={isResolved ? "Reopen" : "Resolve"}
            onClick={() => void changeStatus()}
          >
            {isResolved ? <RotateCcwIcon /> : <CheckIcon />}
            <span className="on-desktop">{isResolved ? "Reopen" : "Resolve"}</span>
          </Button>
        )}
      </header>
      {state === "error" && <p className="quiet">The thread didn’t load. Close it and open it again.</p>}
      <ul className="messages">
        {comments.map((comment) => (
          <li key={comment.id}>
            {comment.deletedAt ? (
              <p className="quiet message">This comment was deleted.</p>
            ) : (
              <Message comment={comment} users={users} viewer={viewer} threadId={thread.id} onChange={announce} />
            )}
          </li>
        ))}
      </ul>
      {hasMore && (
        <Button variant="ghost" size="sm" onClick={() => void loadMore()}>
          Show more replies
        </Button>
      )}
      {viewer?.canComment && (
        <CommentForm
          label="Reply"
          placeholder={isResolved ? "Reply to reopen the thread" : "Reply"}
          action="Reply"
          target={{ threadId: thread.id }}
          post={async (body) => (await reply({ threadId: thread.id, body })).comment.id}
          onDone={announce}
        />
      )}
    </article>
  )
}
