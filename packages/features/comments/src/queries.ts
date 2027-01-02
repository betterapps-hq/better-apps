import { createRepository } from "@better-apps/query"
import type { BetterApp } from "better-apps"
import { queryKey } from "better-apps/client"
import type { CommentsFeature } from "./feature"

/** Shared by headless callers and the React repository. */
export function commentReads<App = BetterApp>() {
  return createRepository<CommentsFeature, App>({
    feature: "comments",
    access: (name, input, { status }) => {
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
  }).endpoints((build) => ({
    listThreads: build.infiniteQuery("listThreads"),
    thread: build.query("getThread"),
    threadCounts: build.batchQuery("countThreads", { field: "counts", limit: 50 }),
    listComments: build.infiniteQuery("listComments"),
    comment: build.query("getComment"),
    threadMentionSuggestions: build.query("suggestMentions"),
    newThreadMentionSuggestions: build.query("suggestMentionsForNewThread")
  }))
}
