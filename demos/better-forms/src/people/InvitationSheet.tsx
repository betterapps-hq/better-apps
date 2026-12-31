import { Button } from "@buildkitgg/shadcn"
import { CopyIcon, ShareIcon } from "lucide-react"
import { Sheet } from "../dialogs/Sheet"
import { copyText } from "../lib/copyText"
import { sendLink } from "../lib/sendLink"
import type { Invitation } from "../server/organization.server"
import { invitationUrl } from "./invitationUrl"

interface InvitationSheetProps {
  invitation: Invitation
  about: string
  /** What the invitation is to. */
  organizationName: string
  onCancel: () => void
  onClose: () => void
}

/** What can be done with an invitation, on a phone. */
export function InvitationSheet({
  invitation: { id, email },
  about,
  organizationName,
  onCancel,
  onClose
}: InvitationSheetProps) {
  const url = invitationUrl(id)
  return (
    <Sheet title={email} about={about} onClose={onClose}>
      <div className="stack gap-2">
        <Button className="button-wide button-big" onClick={() => void sendLink(url, `Join ${organizationName}`)}>
          <ShareIcon />
          Send the link
        </Button>
        <Button
          variant="outline"
          className="button-line button-wide button-big"
          onClick={() => void copyText(url, "Invitation link")}
        >
          <CopyIcon />
          Copy the link
        </Button>
        <Button variant="ghost" className="button-bad button-wide button-big" onClick={onCancel}>
          Cancel the invitation
        </Button>
      </div>
    </Sheet>
  )
}
