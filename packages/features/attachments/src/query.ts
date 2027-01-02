import { createRepository } from "@better-apps/query"
import type { BetterApp } from "better-apps"
import { createAttachmentsClient } from "./client"
import { attachmentReads } from "./queries"

export function createAttachmentsRepository<App = BetterApp>() {
  return createRepository({
    reads: attachmentReads<App>(),
    workflow: createAttachmentsClient<App>
  }).endpoints((build) => ({
    attachFiles: build.mutation("attach"),
    removeAttachment: build.mutation("detach"),
    reorderAttachments: build.mutation("reorder"),
    deleteFile: build.mutation("deleteFile")
  }))
}
