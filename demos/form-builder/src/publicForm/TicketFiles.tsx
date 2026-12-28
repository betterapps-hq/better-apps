import { FileTextIcon } from "lucide-react"
import type { Answers } from "../answers/answerValues"
import type { FormContent } from "../forms/formContent"
import { fileSize } from "../lib/words"
import type { KnownFiles } from "./fields/questionProps"

interface TicketFilesProps {
  content: Pick<FormContent, "questions">
  answers: Answers
  files: KnownFiles
  /** The photo that's at the top already. */
  without: string | null
}

/** The rest of an answer's photos and files, each opening in a tab of its own. */
export function TicketFiles({ content, answers, files, without }: TicketFilesProps) {
  const rest = content.questions
    .filter(({ kind }) => kind === "file")
    .flatMap(({ id }) => answers[id] ?? [])
    .flatMap(({ value }) => (value !== without && files[value] ? [files[value]] : []))
  if (rest.length === 0) {
    return null
  }
  return (
    <ul className="ticket-files">
      {rest.map(({ id, name, contentType, size, url }) => (
        <li key={id}>
          <a href={url} target="_blank" rel="noreferrer">
            {contentType.startsWith("image/") ? (
              <img src={url} alt={name} loading="lazy" />
            ) : (
              <>
                <FileTextIcon className="icon" />
                <span className="stack">
                  <span className="file-name">{name}</span>
                  <span className="muted small">{fileSize(size)}</span>
                </span>
              </>
            )}
          </a>
        </li>
      ))}
    </ul>
  )
}
