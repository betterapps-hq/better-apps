import type { Upload } from "@better-apps/attachments/react"
import {
  Attachment,
  AttachmentAction,
  AttachmentActions,
  AttachmentContent,
  AttachmentDescription,
  AttachmentMedia,
  AttachmentTitle
} from "@buildkitgg/shadcn"
import { BetterAppsClientError } from "better-apps/client"
import { FileTextIcon, XIcon } from "lucide-react"
import { fileLimits } from "./fileLimits"
import { formatSize } from "./formatSize"

interface UploadCardProps {
  upload: Upload
  onRemove: () => void
}

/** Why a file wasn't added, in this app's words for its own limits. */
function whyNotAdded(error: Error): string {
  switch (error instanceof BetterAppsClientError ? error.code : null) {
    case "PAYLOAD_TOO_LARGE": {
      return `Files can be up to ${formatSize(fileLimits.maxSize)}.`
    }
    case "INVALID_INPUT": {
      return "Only PDFs, pictures, sound and plain text can be added."
    }
    default: {
      return error.message
    }
  }
}

/** A file on its way up, or why it didn't get there. */
export function UploadCard({ upload, onRemove }: UploadCardProps) {
  const { name, size, loaded, error, state } = upload
  // Its record is there from the start, so only its state says whether it's all the way up.
  const isDone = state === "done"
  const about = isDone ? formatSize(size) : `${formatSize(loaded)} of ${formatSize(size)}`
  const step = isDone ? "done" : "uploading"
  return (
    <Attachment state={error ? "error" : step}>
      <AttachmentMedia>
        <FileTextIcon />
      </AttachmentMedia>
      <AttachmentContent>
        <AttachmentTitle>{name}</AttachmentTitle>
        {/* The kit's own red for this is too faint to read at this size. */}
        <AttachmentDescription
          className="group-data-[state=error]/attachment:text-destructive"
          role={error ? "alert" : undefined}
        >
          {error ? whyNotAdded(error) : about}
        </AttachmentDescription>
      </AttachmentContent>
      <AttachmentActions>
        <AttachmentAction aria-label={`${error || isDone ? "Remove" : "Stop uploading"} ${name}`} onClick={onRemove}>
          <XIcon />
        </AttachmentAction>
      </AttachmentActions>
    </Attachment>
  )
}
