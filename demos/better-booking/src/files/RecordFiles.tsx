import { useAttachmentsClient, useUpload } from "@better-apps/attachments/react"
import type { ReactNode } from "react"
import type { AttachmentTypes } from "../appTypes"
import { LoadError } from "../components/LoadError"
import { useRefusal } from "../lib/useRefusal"
import { attachmentsRepository } from "../repositories"
import { AddFileButton } from "./AddFileButton"
import { FileCard } from "./FileCard"
import { UploadCard } from "./UploadCard"

interface RecordFilesProps {
  subjectType: AttachmentTypes["subjectType"]
  subjectId: string
  /** Whether the person looking can add files, and take them off. */
  canChange: boolean
  addLabel: string
  /** The first name of whoever added a file, where it's worth saying. */
  nameOf?: (userId: string) => string | undefined
  /** Puts the button and the list where the page wants them. */
  children: (parts: { add: ReactNode; list: ReactNode }) => ReactNode
}

/** The files on a booking or a class. */
export function RecordFiles({ subjectType, subjectId, canChange, addLabel, nameOf, children }: RecordFilesProps) {
  const subject = { subjectType, subjectId }
  const client = useAttachmentsClient()
  const { files, state, error, detach, writeError, isPending } = attachmentsRepository.views.useAttachments(subject)
  const { upload, uploads, cancel, dismiss } = useUpload<AttachmentTypes>(subject)
  // A finished upload shows as one of the record's files.
  const unfinished = uploads.filter(({ state: step }) => step !== "done" && step !== "cancelled")

  useRefusal(writeError)

  const isEmpty = !files.length && !unfinished.length
  const nothing =
    state === "error" ? (
      <LoadError of={{ error, refresh: async () => client.load(subjectType, [subjectId]) }} />
    ) : (
      <p className="muted">{state === "ready" ? "No files yet." : "Loading files"}</p>
    )
  return children({
    add: canChange && (
      <AddFileButton subjectType={subjectType} label={addLabel} onAdd={(added) => void upload(added)} />
    ),
    list: isEmpty ? (
      nothing
    ) : (
      <ul className="file-list">
        {files.map((file) => (
          <li key={file.id}>
            <FileCard
              file={file}
              from={file.createdBy === null ? undefined : nameOf?.(file.createdBy)}
              onRemove={canChange && !isPending(file.id) ? () => void detach(file.id) : undefined}
            />
          </li>
        ))}
        {unfinished.map((entry) => (
          <li key={entry.id}>
            <UploadCard upload={entry} onRemove={() => (entry.error ? dismiss([entry.id]) : cancel(entry.id))} />
          </li>
        ))}
      </ul>
    )
  })
}
