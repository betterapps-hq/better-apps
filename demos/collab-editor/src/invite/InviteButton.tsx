import {
  Button,
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerTitle,
  DrawerTrigger
} from "@buildkitgg/shadcn"
import { UserPlusIcon, XIcon } from "lucide-react"
import { useIsPhone } from "../editor/useIsPhone"
import { useSpace } from "../spaces/useSpace"
import { InvitePanel } from "./InvitePanel"

interface InviteButtonProps {
  /** Leaves only the icon on a phone, where a page's bar has no room for more. */
  isCompact?: boolean
}

/** Opens everything about who's in the space: its link, invites by email, and its people. */
export function InviteButton({ isCompact = false }: InviteButtonProps) {
  const { name } = useSpace()
  const isPhone = useIsPhone()
  const trigger = <Button className="invite-button" data-compact={isCompact || undefined} />
  const label = (
    <>
      <UserPlusIcon />
      <span>Invite</span>
    </>
  )
  if (isPhone) {
    return (
      <Drawer showSwipeHandle>
        <DrawerTrigger render={trigger}>{label}</DrawerTrigger>
        <DrawerContent className="invite">
          <DrawerTitle>Invite to {name}</DrawerTitle>
          <DrawerClose render={<Button variant="ghost" size="icon" aria-label="Close" />}>
            <XIcon />
          </DrawerClose>
          <InvitePanel />
        </DrawerContent>
      </Drawer>
    )
  }
  return (
    <Dialog>
      <DialogTrigger render={trigger}>{label}</DialogTrigger>
      <DialogContent className="invite">
        <DialogTitle>Invite people to {name}</DialogTitle>
        <InvitePanel />
      </DialogContent>
    </Dialog>
  )
}
