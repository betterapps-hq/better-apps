import { Button } from "@buildkitgg/shadcn"
import { CopyIcon } from "lucide-react"
import { WebName } from "../components/WebName"
import { copyText } from "../lib/copyText"

interface RecordPartProps {
  /** What the part is, such as "Name". */
  label: string
  /** The kind of record it's in, such as `CNAME`. */
  type: string
  text: string
}

/** A DNS record's name or value, with a button that copies it. */
export function RecordPart({ label, type, text }: RecordPartProps) {
  return (
    <div className="record-part">
      <p className="grow">
        <span className="muted small">{label}</span>
        <code>
          <WebName>{text}</WebName>
        </code>
      </p>
      <Button
        variant="outline"
        className="button-line button-sm"
        aria-label={`Copy the ${type} record’s ${label.toLowerCase()}`}
        onClick={() => void copyText(text, label)}
      >
        <CopyIcon />
        Copy
      </Button>
    </div>
  )
}
