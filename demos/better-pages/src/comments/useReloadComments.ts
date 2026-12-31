import { useAttachmentsClient } from "@better-apps/attachments/react"
import { useComments } from "@better-apps/comments/react"
import { useReactions } from "@better-apps/reactions/react"
import type { App } from "../appTypes"
import { pageSubject } from "../subjects"

/** Reads a page's comments again: the threads, what's said in those that were read, and what's on each comment. */
export function useReloadComments(pageId: string): () => void {
  const comments = useComments<App>()
  const reactions = useReactions<App>()
  const attachments = useAttachmentsClient<App>()

  async function reload() {
    const subject = pageSubject(pageId)
    const { threadComments } = comments.store.getSnapshot()
    await Promise.all([
      comments.loadThreads(subject, { status: "open", sort: "createdAt" }),
      comments.loadThreads(subject, { status: "resolved", sort: "createdAt" }),
      comments.loadCounts("page", [pageId]),
      ...Object.keys(threadComments).map(async (threadId) => comments.loadThread(threadId))
    ])
    const ids = Object.values(comments.store.getSnapshot().threadComments).flatMap((thread) => thread.ids)
    if (ids.length > 0) {
      await Promise.all([reactions.load("comments.comment", ids), attachments.load("comments.comment", ids)])
    }
  }

  return () => {
    // What was there stays when a load fails, and the hooks keep the error.
    reload().catch((error: unknown) => console.error(error))
  }
}
