import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Switch
} from "@buildkitgg/shadcn"
import { Link } from "@tanstack/react-router"
import { CopyIcon, EllipsisIcon, ExternalLinkIcon, PencilIcon, TrashIcon } from "lucide-react"
import { copyText } from "../lib/copyText"
import { useAction } from "../lib/useAction"
import type { Item } from "../scheduling/bookings"
import { deleteItem, setPublic } from "../scheduling/host.functions"
import { modals } from "../ui"

interface ItemActionsProps {
  item: Item & { canEdit: boolean }
  /** Its booking page. */
  address: string
}

/** Turns an event type or a class on and off, copies its link, and what else there is to do with it. */
export function ItemActions({ item, address }: ItemActionsProps) {
  const { isBusy, run } = useAction()
  const { id, kind, title, isPublic, canEdit } = item

  const turn = (next: boolean) =>
    run(() => setPublic({ data: { id, isPublic: next } }), {
      done: next ? `${title} is on your booking page` : `${title} is off your booking page`
    })

  async function remove() {
    const confirmed = await modals.confirm({
      title: `Delete ${title}?`,
      description: "It disappears from your booking page, and links to it stop working.",
      confirmLabel: "Delete",
      cancelLabel: "Keep it"
    })
    if (confirmed) {
      await run(() => deleteItem({ data: { id } }), { done: `${title} is deleted` })
    }
  }

  return (
    <div className="row">
      <Switch
        aria-label={`${title} is on your booking page`}
        checked={isPublic}
        disabled={!canEdit || isBusy}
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
          {canEdit && (
            <DropdownMenuItem
              render={
                kind === "class" ? (
                  <Link to="/classes/$id/edit" params={{ id }} />
                ) : (
                  <Link to="/event-types/$id" params={{ id }} />
                )
              }
            >
              <PencilIcon />
              Edit
            </DropdownMenuItem>
          )}
          {canEdit && (
            <>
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
