import { FileTextIcon } from "lucide-react"
import { fileSize } from "../lib/fileSize"
import { attachmentsRepository } from "../repositories"
import { commentSubject } from "./reactionEmojis"

interface CommentFilesProps {
  commentId: string
}

/** The files on a comment. Each opens in its own tab. */
export function CommentFiles({ commentId }: CommentFilesProps) {
  const { files, state } = attachmentsRepository.views.useAttachments(commentSubject(commentId))
  if (state === "error") {
    return <p className="quiet">The files didn’t load.</p>
  }
  if (files.length === 0) {
    return null
  }
  return (
    <ul className="files" aria-label="Files">
      {files.map(({ id, name, contentType, size, url }) => (
        <li key={id}>
          <a href={url ?? undefined} target="_blank" rel="noreferrer" className="file">
            <span className="file-picture">
              {contentType.startsWith("image/") ? (
                <img src={url ?? undefined} alt="" loading="lazy" />
              ) : (
                <FileTextIcon />
              )}
            </span>
            <span className="two-lines">
              <strong>{name}</strong>
              <span>{fileSize(size)}</span>
            </span>
          </a>
        </li>
      ))}
    </ul>
  )
}
