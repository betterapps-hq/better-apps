import type { Upload } from "@better-apps/attachments/react"
import { Button } from "@buildkitgg/shadcn"
import { BetterAppsClientError } from "better-apps/client"
import { FileTextIcon, XIcon } from "lucide-react"
import { fileSize } from "../lib/fileSize"

interface DraftFilesProps {
  uploads: readonly Upload[]
  /** The largest a file can be, in bytes, once that's known. */
  maxSize: number | undefined
  onRemove(uploadId: string): void
}

/** Why a file won't come along. */
function problemWith({ error }: Upload, maxSize: number | undefined): string {
  // The server counts in bytes.
  const isTooLarge = error instanceof BetterAppsClientError && error.code === "PAYLOAD_TOO_LARGE"
  if (isTooLarge && maxSize !== undefined) {
    return `It’s too large. Files can be up to ${fileSize(maxSize)}.`
  }
  return error?.message ?? "It didn’t upload."
}

/** How far a file is. */
function progressOf({ state, loaded, size }: Upload): string {
  return state === "done" ? fileSize(size) : `Uploading, ${Math.floor((100 * loaded) / Math.max(1, size))}%`
}

/** The files that go with a comment that's being written. */
export function DraftFiles({ uploads, maxSize, onRemove }: DraftFilesProps) {
  if (uploads.length === 0) {
    return null
  }
  return (
    <ul className="files" aria-label="Files to send">
      {uploads.map((upload) => {
        const isFailed = upload.state === "error"
        return (
          <li key={upload.id} className="file" data-failed={isFailed || undefined}>
            <span className="file-picture">
              <FileTextIcon />
            </span>
            <span className="two-lines">
              <strong>{upload.name}</strong>
              <span role={isFailed ? "alert" : undefined}>
                {isFailed ? problemWith(upload, maxSize) : progressOf(upload)}
              </span>
            </span>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={`Remove ${upload.name}`}
              onClick={() => onRemove(upload.id)}
            >
              <XIcon />
            </Button>
          </li>
        )
      })}
    </ul>
  )
}
