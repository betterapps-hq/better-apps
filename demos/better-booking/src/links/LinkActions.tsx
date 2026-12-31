import type { ShortLink } from "@better-apps/short-links/react"
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from "@buildkitgg/shadcn"
import { CopyIcon, EllipsisIcon, ExternalLinkIcon, PauseIcon, PencilIcon, PlayIcon, TrashIcon } from "lucide-react"
import { copyText } from "../lib/copyText"
import { useAction } from "../lib/useAction"
import { useRefusal } from "../lib/useRefusal"
import { modals } from "../ui"
import type { StudioLinks } from "./useStudioLinks"

interface LinkActionsProps {
  link: ShortLink
  client: StudioLinks["client"]
  onEdit: () => void
}

export function LinkActions({ link, client, onEdit }: LinkActionsProps) {
  const { writeError, run } = useAction()
  useRefusal(writeError)
  const { id, code, shortUrl, enabled } = link

  const turn = () =>
    run(() => client.update({ linkId: id, enabled: !enabled }), enabled ? "The link is off" : "The link is on")

  async function remove() {
    const confirmed = await modals.confirm({
      title: `Delete /s/${code}?`,
      description: "It stops working everywhere you’ve shared it, and its clicks are gone.",
      confirmLabel: "Delete link",
      cancelLabel: "Keep it"
    })
    if (confirmed) {
      await run(() => client.remove(id), "The link is deleted")
    }
  }

  return (
    <div className="row">
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={`Copy /s/${code}`}
        disabled={!shortUrl}
        onClick={() => shortUrl && void copyText(shortUrl, "Link")}
      >
        <CopyIcon />
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`More for /s/${code}`} />}>
          <EllipsisIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {shortUrl && enabled && (
            <DropdownMenuItem render={<a href={shortUrl} target="_blank" rel="noreferrer" aria-label="Open" />}>
              <ExternalLinkIcon />
              Open
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onClick={onEdit}>
            <PencilIcon />
            Change
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => void turn()}>
            {enabled ? <PauseIcon /> : <PlayIcon />}
            {enabled ? "Turn off" : "Turn on"}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onClick={() => void remove()}>
            <TrashIcon />
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
