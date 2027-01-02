import { createRepository, featureSignal, perSession } from "@better-apps/query"
import type { BetterApp } from "better-apps"
import type { BetterAppsClient } from "better-apps/client"
import { createCommentsClient } from "./client"
import type { ThreadTarget } from "./options"
import { commentReads } from "./queries"

function commentWrites<App>(client: BetterAppsClient<App>) {
  const comments = createCommentsClient(client)
  // A headless caller can start with just an id. The optimistic workflow needs the thread and its viewer.
  function withThread<Input extends ThreadTarget, Output>(write: (input: Input) => Promise<Output>) {
    return async (input: Input) => {
      if (!comments.store.getSnapshot().threads[input.threadId]) {
        const signal = featureSignal(client, "comments")
        await comments.loadThread(input.threadId)
        // Loading can discover a new viewer. Never submit the previous viewer's draft as that person.
        signal.throwIfAborted()
      }
      return write(input)
    }
  }
  return {
    ...comments,
    updateThread: withThread(comments.updateThread),
    resolveThread: withThread(comments.resolveThread),
    reopenThread: withThread(comments.reopenThread),
    updateAnchor: withThread(comments.updateAnchor),
    removeAnchor: withThread(comments.removeAnchor),
    reply: withThread(comments.reply)
  }
}

const sessionWrites = /* @__PURE__ */ perSession(commentWrites)

export function createCommentsRepository<App = BetterApp>() {
  return createRepository({
    reads: commentReads<App>(),
    workflow: sessionWrites<App>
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
