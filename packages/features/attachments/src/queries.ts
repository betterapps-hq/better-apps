import { createRepository } from "@better-apps/query"
import type { BetterApp } from "better-apps"
import { queryKey } from "better-apps/client"
import type { AttachmentsFeature } from "./feature"
import { renewIn } from "./renewIn"

export function attachmentReads<App = BetterApp>() {
  return createRepository<AttachmentsFeature, App>({
    feature: "attachments",
    access: (name, input, { status }) => (status === 401 ? "session" : queryKey(name, input))
  }).endpoints((build) => ({
    attachmentFiles: build.batchQuery("listFiles", {
      field: "files",
      limit: 20,
      refetchInterval: (files) => renewIn(files ?? [], Date.now()) ?? false
    }),
    attachmentSettings: build.query("getSettings"),
    file: build.query("getFile", {
      refetchInterval: (data) => renewIn(data ? [data.file] : [], Date.now()) ?? false
    }),
    ownFiles: build.infiniteQuery("listOwnFiles", {
      refetchInterval: (data) => renewIn(data?.pages.flatMap((page) => page.files) ?? [], Date.now()) ?? false
    })
  }))
}
