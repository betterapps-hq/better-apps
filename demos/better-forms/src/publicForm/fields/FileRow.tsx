import { FileTextIcon } from "lucide-react"
import type { ReactNode } from "react"
import { fileSize } from "../../lib/words"
import type { ShownFile } from "../../server/files.server"

interface FileRowProps {
  file: Pick<ShownFile, "name" | "size" | "contentType" | "url">
  onRemove: () => void
}

/** A file that was added before this page was opened. */
export function FileRow({ file: { name, size, contentType, url }, onRemove }: FileRowProps) {
  return (
    <li className="file">
      <FilePicture>{url && contentType.startsWith("image/") ? <img src={url} alt="" /> : <FileTextIcon />}</FilePicture>
      <span className="stack grow">
        <span className="file-name">{name}</span>
        <span className="muted small">{fileSize(size)}</span>
      </span>
      <button type="button" className="text-link" aria-label={`Remove ${name}`} onClick={onRemove}>
        Remove
      </button>
    </li>
  )
}

/** A small picture of a file, next to its name. */
export function FilePicture({ children }: { children: ReactNode }) {
  return (
    <span className="file-picture" aria-hidden="true">
      {children}
    </span>
  )
}
