import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@buildkitgg/shadcn"
import { EllipsisIcon, LinkIcon, PencilIcon, QrCodeIcon, UnlinkIcon } from "lucide-react"
import type { LinkActions } from "./linkActions"
import type { FormLink } from "./useFormLinks"

interface LinkMenuProps extends LinkActions {
  link: FormLink
}

export function LinkMenu({ link, onRename, onShowPoster, onTurnOff, onTurnOn }: LinkMenuProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button variant="ghost" className="button-quiet button-icon" aria-label={`More for “${link.notes.name}”`} />
        }
      >
        <EllipsisIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={() => onRename(link)}>
          <PencilIcon />
          Rename
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => onShowPoster(link)}>
          <QrCodeIcon />
          Show its poster
        </DropdownMenuItem>
        {link.isOn ? (
          <DropdownMenuItem variant="destructive" onClick={() => onTurnOff(link)}>
            <UnlinkIcon />
            Turn off
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem onClick={() => onTurnOn(link)}>
            <LinkIcon />
            Turn on
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
