import { Button } from "@buildkitgg/shadcn"
import { canComment } from "../spaces/roles"
import { useSpace } from "../spaces/useSpace"
import { ThreadCard } from "./ThreadCard"
import { ThreadRow } from "./ThreadRow"
import { useAreLoaded } from "./useAreLoaded"
import type { PageComments } from "./usePageComments"

interface ThreadListProps {
  comments: PageComments
}

/** The open or the resolved threads, one of them opened to read and reply. */
export function ThreadList({ comments }: ThreadListProps) {
  const { viewer } = useSpace()
  const { status, openThreads, resolvedThreads, activeId, draft } = comments
  const { threads, state, hasMore, loadMore } = status === "open" ? openThreads : resolvedThreads
  const areLoaded = useAreLoaded(threads)
  if (state === "error" && threads.length === 0) {
    return <p className="quiet panel-note">The comments didn’t load. Check your connection and open them again.</p>
  }
  if (state !== "ready" && threads.length === 0) {
    return <p className="quiet panel-note">Loading comments…</p>
  }
  if (threads.length === 0) {
    const howToStart =
      canComment({ roles: [viewer.role] }) && "Select words in the page and choose Comment to start one."
    return draft ? null : (
      <p className="quiet panel-note">
        {status === "open" ? <>No open comments. {howToStart}</> : "Resolved threads move here."}
      </p>
    )
  }
  return (
    <>
      <ul className="threads">
        {threads.map((thread) => (
          <li key={thread.id} data-active={thread.id === activeId || undefined}>
            {thread.id === activeId ? (
              <ThreadCard thread={thread} comments={comments} areRowsLoaded={areLoaded} />
            ) : (
              <ThreadRow thread={thread} onOpen={() => comments.openThread(thread.id)} />
            )}
          </li>
        ))}
      </ul>
      {hasMore && (
        <Button variant="ghost" onClick={() => void loadMore()}>
          Show more
        </Button>
      )}
    </>
  )
}
