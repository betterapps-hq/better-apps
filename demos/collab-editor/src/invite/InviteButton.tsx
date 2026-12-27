import {
  Button,
  Dialog,
  DialogContent,
  DialogTitle,
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerTitle
} from "@buildkitgg/shadcn"
import { UserPlusIcon, XIcon } from "lucide-react"
import { useState } from "react"
import { useOpenedOnPhone } from "../editor/useIsPhone"
import { useSpace } from "../spaces/useSpace"
import { InvitePanel } from "./InvitePanel"

interface InviteButtonProps {
  /** Leaves only the icon on a phone, where a page's bar has no room for more. */
  isCompact?: boolean
}

/** Opens everything about who's in the space: its link, invites by email, and its people. */
export function InviteButton({ isCompact = false }: InviteButtonProps) {
  const { name } = useSpace()
  const [isOpen, setOpen] = useState(false)
  const isPhone = useOpenedOnPhone(isOpen)
  return (
    <>
      {/* Outside what it opens, so it's still there to take the focus back when that changes with the window. */}
      <Button
        className="invite-button"
        data-compact={isCompact || undefined}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        onClick={() => setOpen(true)}
      >
        <UserPlusIcon />
        <span>Invite</span>
      </Button>
      {isPhone ? (
        <Drawer open={isOpen} onOpenChange={setOpen} showSwipeHandle>
          <DrawerContent className="invite">
            <DrawerTitle>Invite to {name}</DrawerTitle>
            <DrawerClose render={<Button variant="ghost" size="icon" aria-label="Close" />}>
              <XIcon />
            </DrawerClose>
            <InvitePanel />
          </DrawerContent>
        </Drawer>
      ) : (
        <Dialog open={isOpen} onOpenChange={setOpen}>
          <DialogContent className="invite">
            <DialogTitle>Invite people to {name}</DialogTitle>
            <InvitePanel />
          </DialogContent>
        </Dialog>
      )}
    </>
  )
}
