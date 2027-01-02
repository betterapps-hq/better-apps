import { createRepository, actions } from "@better-apps/query"
import type { BetterApp } from "better-apps"
import { queryKey } from "better-apps/client"
import type { CommentsFeature } from "./feature"

/** Shared by headless callers and the React repository. */
export function createCommentsRepository<App = BetterApp>() {
  const { read, list, write, remove, subjects } = actions<CommentsFeature, App>(
    "comments",
    (name, input, { status }) => {
      if (status === 401) {
        return "session"
      }
      const { subjectType, subjectId, threadId } = input
      if (subjectId !== undefined) {
        return queryKey("subject", { subjectType, subjectId })
      }
      if (threadId !== undefined) {
        return queryKey("thread", { threadId })
      }
      return queryKey(name, input)
    }
  )
  // A reply can also change thread ordering, visibility and counts.
  const changed = () => [["comments"]]
  return createRepository({
    feature: "comments",
    endpoints: {
      listThreads: list("listThreads"),
      thread: read("getThread"),
      threadCounts: subjects("countThreads", "counts", 50),
      createThread: write("createThread", changed),
      updateThread: write("updateThread", changed),
      deleteThread: remove("deleteThread", changed),
      resolveThread: write("resolveThread", changed),
      reopenThread: write("reopenThread", changed),
      updateAnchor: write("updateAnchor", changed),
      removeAnchor: write("removeAnchor", changed),
      listComments: list("listComments"),
      comment: read("getComment"),
      reply: write("reply", changed),
      editComment: write("editComment", changed),
      deleteComment: write("deleteComment", changed),
      threadMentionSuggestions: read("suggestMentions"),
      newThreadMentionSuggestions: read("suggestMentionsForNewThread")
    }
  })
}
