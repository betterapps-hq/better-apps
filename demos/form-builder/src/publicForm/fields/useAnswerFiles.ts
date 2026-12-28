import type { FileInfo } from "@better-apps/uploadcn"
import { useDraftUploader } from "@better-apps/uploadcn/react"
import type { UploadItem } from "@uploadcn/core"
import { useUploadGuard, useUploadSelector } from "@uploadcn/react"
import { useEffect } from "react"
import { given } from "../../answers/formValues"
import { mostFiles, whyNotAnswer } from "../../answers/whyNotAnswer"
import type { AttachmentTypes } from "../../appTypes"
import { fileTypes } from "../../files/fileTypes"
import type { Question } from "../../questions/question"
import type { ShownFile } from "../../server/files.server"
import { responseType } from "../../server/recordTypes"
import { startGuestSession } from "../../session/guestSession"
import type { AnswerForm } from "../useAnswerForm"

interface AnswerFilesOptions {
  form: AnswerForm
  question: Question
  /** Runs once a file is in, with what a page needs to show it. */
  onFile: (file: ShownFile) => void
}

/** The file as a page shows it. Until the server gives its address, the browser's own copy stands in. */
const toShown = ({ result, file }: UploadItem<FileInfo>): ShownFile | null =>
  result
    ? {
        id: result.id,
        name: result.name,
        contentType: result.contentType,
        size: result.size,
        url: result.url ?? URL.createObjectURL(file)
      }
    : null

/** Sends up the files someone answers a question with, and keeps the ones that are in as the answer. */
export function useAnswerFiles({ form, question, onFile }: AnswerFilesOptions) {
  const { id, accepts } = question
  const name = `files.${id}` as const
  const { uploader, busy } = useDraftUploader<AttachmentTypes>(responseType, {
    accept: fileTypes[accepts] ?? "",
    maxFiles: mostFiles,
    // Runs before a file goes up. Whoever answers may not have a session yet.
    transform: async (file) => {
      await startGuestSession()
      return file
    }
  })
  useUploadGuard(uploader)

  useEffect(() => {
    const listeners = [
      uploader.on("success", ({ item }) => {
        const file = toShown(item)
        if (file) {
          onFile(file)
          form.setFieldValue(name, (ids) => [...(ids ?? []), file.id])
        }
      }),
      uploader.on("remove", ({ item }) => {
        form.setFieldValue(name, (ids) => (ids ?? []).filter((fileId) => fileId !== item.result?.id))
      })
    ]
    return () => {
      for (const stop of listeners) {
        stop()
      }
    }
  }, [uploader, form, name, onFile])

  useEffect(() => form.setFieldValue(`uploading.${id}`, busy), [form, id, busy])

  const items = useUploadSelector(uploader, (state) => state.items)

  /** Why the files can't be sent like this, or nothing. */
  function whyNotFiles(fileIds: string[]): string | undefined {
    // One that isn't in would be missing from the answer without a word.
    const stuck = uploader.getState().items.find(({ status }) => status === "error" || status === "rejected")
    if (stuck) {
      return stuck.status === "error"
        ? `“${stuck.name}” isn’t in yet. Try it again, or remove it.`
        : `“${stuck.name}” can’t be added. Remove it to go on.`
    }
    // One that's still going up counts. Sending waits for it.
    return busy ? undefined : whyNotAnswer(question, given.files(fileIds))
  }

  return { name, uploader, items, whyNotFiles }
}
