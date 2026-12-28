import { Button } from "@buildkitgg/shadcn"
import { CopyIcon, LinkIcon, ListPlusIcon, PlusIcon } from "lucide-react"
import { copyText } from "../lib/copyText"
import type { FormLink } from "./useFormLinks"

interface FirstLinksProps {
  /** The short link the form got when it was published. */
  link: FormLink | undefined
  onNew: () => void
}

/** What short links are for, right after a form is published for the first time. */
export function FirstLinks({ link, onNew }: FirstLinksProps) {
  return (
    <ul className="card first-links">
      {link && (
        <li>
          <span className="tile">
            <LinkIcon />
          </span>
          <span className="grow">
            <strong>{link.address}</strong>
            <span className="muted small">A short link to the same form. It’s on the poster.</span>
          </span>
          <Button
            variant="outline"
            className="button-line"
            aria-label={`Copy ${link.address}`}
            onClick={() => void copyText(link.url, "Link")}
          >
            <CopyIcon />
            Copy
          </Button>
        </li>
      )}
      <li>
        <span className="tile">
          <ListPlusIcon />
        </span>
        <span className="grow">
          <strong>A link for each place</strong>
          <span className="muted small">
            With one for your newsletter and one for a poster, you’ll see which brings answers.
          </span>
        </span>
        <Button variant="outline" className="button-line" onClick={onNew}>
          <PlusIcon />
          New link
        </Button>
      </li>
    </ul>
  )
}
