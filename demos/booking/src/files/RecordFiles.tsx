import { useAttachments, useUpload } from "@better-apps/attachments/react"
import type { ReactNode } from "react"
import type { AttachmentTypes } from "../appTypes"
import { alerts } from "../ui"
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
  /** Runs before the first upload, such as to give a guest a session. */
  beforeAdd?: () => Promise<unknown>
  /** Puts the button and the list where the page wants them. */
  children: (parts: { add: ReactNode; list: ReactNode }) => ReactNode
}

/** The files on a booking or a class. */
export function RecordFiles({
  subjectType,
  subjectId,
  canChange,
  addLabel,
  nameOf,
  beforeAdd,
  children
}: RecordFilesProps) {
  const subject = { subjectType, subjectId }
  const { files, state, detach } = useAttachments<AttachmentTypes>(subject)
  const { upload, uploads, cancel, dismiss } = useUpload<AttachmentTypes>(subject)
  // A finished upload shows as one of the record's files.
  const unfinished = uploads.filter(({ file, state: step }) => !file && step !== "cancelled")

  async function add(added: File[]) {
    alerts.dismiss("files")
    try {
      await beforeAdd?.()
      await upload(added)
    } catch (error) {
      console.error(error)
      alerts.error({ id: "files", title: "The file wasn’t added. Try again." })
    }
  }

  async function remove(fileId: string, name: string) {
    try {
      await detach(fileId)
    } catch (error) {
      console.error(error)
      alerts.error({ id: "files", title: `${name} couldn’t be removed. Try again.` })
    }
  }

  const isEmpty = !files.length && !unfinished.length
  const messages = { idle: "", loading: "Loading files", ready: "No files yet.", error: "The files didn’t load." }
  return children({
    add: canChange && <AddFileButton label={addLabel} onAdd={(added) => void add(added)} />,
    list: isEmpty ? (
      <p className="muted">{messages[state]}</p>
    ) : (
      <ul className="file-list">
        {files.map((file) => (
          <li key={file.id}>
            <FileCard
              file={file}
              from={nameOf?.(file.createdBy)}
              onRemove={canChange ? () => void remove(file.id, file.name) : undefined}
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
