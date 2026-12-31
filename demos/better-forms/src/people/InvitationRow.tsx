import { Button } from "@buildkitgg/shadcn"
import { CopyIcon, MailIcon } from "lucide-react"
import { copyText } from "../lib/copyText"
import type { Invitation } from "../server/organization.server"
import { invitationUrl } from "./invitationUrl"

interface InvitationRowProps {
  invitation: Invitation
  /** Such as "Invited yesterday as a member". */
  about: string
  onCancel: () => void
}

/** Someone who's invited, and hasn't joined yet. */
export function InvitationRow({ invitation: { id, email }, about, onCancel }: InvitationRowProps) {
  return (
    <li className="person">
      <span className="invited" aria-hidden="true">
        <MailIcon />
      </span>
      <span className="grow">
        <strong className="one-line">{email}</strong>
        <span className="muted small">{about}</span>
      </span>
      <Button
        variant="ghost"
        className="button-quiet button-sm"
        aria-label={`Copy link for ${email}`}
        onClick={() => void copyText(invitationUrl(id), "Invitation link")}
      >
        <CopyIcon />
        Copy link
      </Button>
      <Button
        variant="ghost"
        className="button-quiet button-sm"
        aria-label={`Cancel the invitation for ${email}`}
        onClick={onCancel}
      >
        Cancel
      </Button>
    </li>
  )
}
