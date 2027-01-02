import { createRepository } from "@better-apps/query"
import type { BetterApp } from "better-apps"
import { createCommentsClient } from "./client"
import { commentReads } from "./queries"

export function createCommentsRepository<App = BetterApp>() {
  return createRepository({
    reads: commentReads<App>(),
    workflow: createCommentsClient<App>
  }).endpoints((build) => ({
    createThread: build.mutation("createThread"),
    updateThread: build.mutation("updateThread"),
    deleteThread: build.mutation("deleteThread"),
    resolveThread: build.mutation("resolveThread"),
    reopenThread: build.mutation("reopenThread"),
    updateAnchor: build.mutation("updateAnchor"),
    removeAnchor: build.mutation("removeAnchor"),
    reply: build.mutation("reply"),
    editComment: build.mutation("editComment"),
    deleteComment: build.mutation("deleteComment")
  }))
}
