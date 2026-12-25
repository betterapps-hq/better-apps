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
import { attempt } from "../lib/attempt"
import { copyText } from "../lib/copyText"
import { useAction } from "../lib/useAction"
import { modals } from "../ui"
import type { StudioLinks } from "./useStudioLinks"

interface LinkActionsProps {
  link: ShortLink
  client: StudioLinks["client"]
  canChange: boolean
  onEdit: () => void
}

export function LinkActions({ link, client, canChange, onEdit }: LinkActionsProps) {
  const { run } = useAction()
  const { id, code, shortUrl, enabled } = link

  const turn = () =>
    run(() => attempt(client.update({ id, enabled: !enabled })), {
      done: enabled ? "The link is off" : "The link is on"
    })

  async function remove() {
    const confirmed = await modals.confirm({
      title: `Delete /s/${code}?`,
      description: "It stops working everywhere you’ve shared it, and its clicks are gone.",
      confirmLabel: "Delete link",
      cancelLabel: "Keep it"
    })
    if (confirmed) {
      await run(() => attempt(client.remove(id)), { done: "The link is deleted" })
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
          {canChange && (
            <>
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
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
