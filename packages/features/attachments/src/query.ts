import { createRepository, actions, mutation, type QueryOperation } from "@better-apps/query"
import type { BetterApp } from "better-apps"
import { queryKey, type BetterAppsClient, type Serialized } from "better-apps/client"
import {
  createAttachmentsClient,
  type AttachmentSettings,
  type AppAttachmentsTypes,
  type Subject,
  type AttachedFile
} from "./client"
import type { AttachmentsFeature } from "./feature"
import type { AttachInput, DetachInput, ReorderInput, SettingsInput } from "./options"
import { renewIn } from "./renewIn"

const attachmentActions = /* @__PURE__ */ actions<AttachmentsFeature>("attachments", (name, input, { status }) =>
  status === 401 ? "session" : queryKey(name, input)
)
const filesBySubject = /* @__PURE__ */ attachmentActions.subjects("listFiles", "files", 20)

export function createAttachmentsRepository<App = BetterApp>() {
  const { read, list } = attachmentActions
  type Types = AppAttachmentsTypes<App>
  const workflow = (client: object) => createAttachmentsClient<App>(client as BetterAppsClient<App>)
  const attachmentFiles: QueryOperation<Subject<Types["subjectType"]>, Serialized<AttachedFile[]> | null> = {
    ...filesBySubject
  }
  const file = read("getFile")
  const ownFiles = list("listOwnFiles")
  attachmentFiles.refetchInterval = (files) => renewIn(files ?? [], Date.now()) ?? false
  file.refetchInterval = (data) => renewIn(data ? [data.file] : [], Date.now()) ?? false
  ownFiles.refetchInterval = (data) => renewIn(data?.pages.flatMap((page) => page.files) ?? [], Date.now()) ?? false
  return createRepository({
    feature: "attachments",
    endpoints: {
      attachmentFiles,
      attachmentSettings: read("getSettings") as QueryOperation<
        SettingsInput<Types["subjectType"]>,
        AttachmentSettings
      >,
      file,
      ownFiles,
      attachFiles: mutation("attachments", "attach", {
        write: (client, input: AttachInput<Types["subjectType"]>) => workflow(client).attach(input, input.fileIds),
        invalidates: []
      }),
      removeAttachment: mutation("attachments", "detach", {
        write: (client, input: DetachInput<Types["subjectType"]>) => workflow(client).detach(input, input.fileId),
        invalidates: []
      }),
      reorderAttachments: mutation("attachments", "reorder", {
        write: (client, input: ReorderInput<Types["subjectType"]>) => workflow(client).reorder(input, input.fileIds),
        invalidates: []
      }),
      deleteFile: mutation("attachments", "deleteFile", {
        write: (client, { fileId }: { fileId: string }) => workflow(client).deleteFile(fileId),
        invalidates: []
      })
    }
  })
}
