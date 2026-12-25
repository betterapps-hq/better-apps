import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Switch
} from "@buildkitgg/shadcn"
import { ArchiveIcon, CopyIcon, EllipsisIcon, ExternalLinkIcon, PencilIcon } from "lucide-react"
import type { ReactElement } from "react"
import { announce } from "../lib/announce"
import { copyText } from "../lib/copyText"

interface PageActionsProps {
  title: string
  /** Its booking page. */
  address: string
  isPublic: boolean
  canManage: boolean
  isPending: boolean
  /** Puts it on the booking page or takes it off, and gives back whether that went through. */
  onTurn: (isPublic: boolean) => Promise<boolean>
  /** The link to where it's changed. */
  edit: ReactElement
  /** What ends it, such as "Archive". */
  endLabel: string
  onEnd: () => void
}

/** Turns an event type or a class on and off, copies its link, and what else there is to do with it. */
export function PageActions(props: PageActionsProps) {
  const { title, address, isPublic, canManage, isPending, onTurn, edit, endLabel, onEnd } = props

  async function turn(next: boolean) {
    if (await onTurn(next)) {
      announce(next ? `${title} is on your booking page` : `${title} is off your booking page`)
    }
  }

  return (
    <div className="row">
      <Switch
        aria-label={`${title} is on your booking page`}
        checked={isPublic}
        disabled={!canManage || isPending}
        onCheckedChange={(next) => void turn(next)}
      />
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={`Copy the link to ${title}`}
        onClick={() => void copyText(address, "Link")}
      >
        <CopyIcon />
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`More for ${title}`} />}>
          <EllipsisIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {isPublic && (
            <DropdownMenuItem
              render={<a href={address} target="_blank" rel="noreferrer" aria-label="Open the booking page" />}
            >
              <ExternalLinkIcon />
              Open the booking page
            </DropdownMenuItem>
          )}
          <DropdownMenuItem render={edit}>
            <PencilIcon />
            {canManage ? "Edit" : "See the details"}
          </DropdownMenuItem>
          {canManage && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onClick={onEnd}>
                <ArchiveIcon />
                {endLabel}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
