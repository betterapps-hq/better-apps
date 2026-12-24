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
import { FileTextIcon, XIcon } from "lucide-react"
import { formatSize } from "./formatSize"

interface UploadCardProps {
  upload: Upload
  onRemove: () => void
}

/** A file on its way up, or why it didn't get there. */
export function UploadCard({ upload, onRemove }: UploadCardProps) {
  const { name, size, loaded, error, file } = upload
  const about = file ? formatSize(size) : `${formatSize(loaded)} of ${formatSize(size)}`
  const state = file ? "done" : "uploading"
  return (
    <Attachment state={error ? "error" : state}>
      <AttachmentMedia>
        <FileTextIcon />
      </AttachmentMedia>
      <AttachmentContent>
        <AttachmentTitle>{name}</AttachmentTitle>
        <AttachmentDescription role={error ? "alert" : undefined}>
          {error ? error.message : about}
        </AttachmentDescription>
      </AttachmentContent>
      <AttachmentActions>
        <AttachmentAction aria-label={error || file ? `Remove ${name}` : `Stop uploading ${name}`} onClick={onRemove}>
          <XIcon />
        </AttachmentAction>
      </AttachmentActions>
    </Attachment>
  )
}
