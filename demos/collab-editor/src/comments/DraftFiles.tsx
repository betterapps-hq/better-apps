import type { Upload } from "@better-apps/attachments/react"
import { Button } from "@buildkitgg/shadcn"
import { FileTextIcon, XIcon } from "lucide-react"
import { fileSize } from "../lib/fileSize"

interface DraftFilesProps {
  uploads: readonly Upload[]
  onRemove(uploadId: string): void
}

/** How far a file is, or why it won't come along. */
function progressOf({ state, error, loaded, size }: Upload): string {
  if (state === "error") {
    return error?.message ?? "It didn’t upload."
  }
  return state === "done" ? fileSize(size) : `Uploading, ${Math.floor((100 * loaded) / Math.max(1, size))}%`
}

/** The files that go with a comment that's being written. */
export function DraftFiles({ uploads, onRemove }: DraftFilesProps) {
  if (uploads.length === 0) {
    return null
  }
  return (
    <ul className="files" aria-label="Files to send">
      {uploads.map((upload) => (
        <li key={upload.id} className="file" data-failed={upload.state === "error" || undefined}>
          <span className="file-picture">
            <FileTextIcon />
          </span>
          <span className="two-lines">
            <strong>{upload.name}</strong>
            <span role={upload.state === "error" ? "alert" : undefined}>{progressOf(upload)}</span>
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
      ))}
    </ul>
  )
}
