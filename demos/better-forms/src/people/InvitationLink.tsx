import { Button } from "@buildkitgg/shadcn"
import { CopyIcon } from "lucide-react"
import { useEffect, useRef } from "react"
import { shownAddress } from "../lib/addresses"
import { copyText } from "../lib/copyText"
import { invitationUrl } from "./invitationUrl"

interface InvitationLinkProps {
  id: string
  email: string
  /** Starts another invitation. */
  onNext: () => void
}

/** An invitation that was just made, with the link to send. */
export function InvitationLink({ id, email, onNext }: InvitationLinkProps) {
  const url = invitationUrl(id)
  const heading = useRef<HTMLHeadingElement>(null)

  // The button that was pressed is gone.
  useEffect(() => heading.current?.focus(), [])

  return (
    <div className="stack gap-4">
      <div className="stack gap-1">
        <h3 ref={heading} tabIndex={-1} className="invitation-title">
          The invitation is ready
        </h3>
        <p className="muted">Send this link to {email}. It’s only for that address.</p>
      </div>
      <p className="invitation-address one-line">{shownAddress(url)}</p>
      <div className="stack gap-2">
        <Button className="button-wide button-big" onClick={() => void copyText(url, "Invitation link")}>
          <CopyIcon />
          Copy the link
        </Button>
        <Button variant="ghost" className="button-wide button-quiet" onClick={onNext}>
          Invite someone else
        </Button>
      </div>
    </div>
  )
}
