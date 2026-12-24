import type { AttachedFile } from "@better-apps/attachments/react"
import {
  Attachment,
  AttachmentAction,
  AttachmentActions,
  AttachmentContent,
  AttachmentDescription,
  AttachmentMedia,
  AttachmentTitle
} from "@buildkitgg/shadcn"
import { DownloadIcon, FileTextIcon, XIcon } from "lucide-react"
import { formatSize } from "./formatSize"

interface FileCardProps {
  file: AttachedFile
  /** Who added it, such as "Ada". */
  from?: string | undefined
  /** Takes it off, for people who can. */
  onRemove?: (() => void) | undefined
}

/** A file's download address, asking for a download rather than a page. */
function downloadUrl(url: string): string {
  const address = new URL(url, window.location.href)
  address.searchParams.set("download", "1")
  return address.href
}

export function FileCard({ file, from, onRemove }: FileCardProps) {
  const { name, size, url } = file
  return (
    <Attachment>
      <AttachmentMedia>
        <FileTextIcon />
      </AttachmentMedia>
      <AttachmentContent>
        <AttachmentTitle>{name}</AttachmentTitle>
        <AttachmentDescription>
          {formatSize(size)}
          {from && `, from ${from}`}
        </AttachmentDescription>
      </AttachmentContent>
      <AttachmentActions>
        {onRemove && (
          <AttachmentAction className="file-remove" aria-label={`Remove ${name}`} onClick={onRemove}>
            <XIcon />
          </AttachmentAction>
        )}
        <AttachmentAction
          aria-label={`Download ${name}`}
          disabled={url === null}
          onClick={() => url && window.location.assign(downloadUrl(url))}
        >
          <DownloadIcon />
        </AttachmentAction>
      </AttachmentActions>
    </Attachment>
  )
}
