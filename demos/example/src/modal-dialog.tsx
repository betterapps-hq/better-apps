import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from "@buildkitgg/shadcn"
import { baseUiComponents, type ModalAdapter } from "@buildkitgg/shadcn-modals-manager"
import type { ComponentProps } from "react"

/**
 * Leaves out where the modal manager wants the focus back, so Base UI decides. The manager gives it back to the button
 * that asked, even when an answer has already moved it on, and it's lost if that button then goes. Base UI only gives it
 * back while nothing else has it.
 */
function ModalContent({ finalFocus: _finalFocus, ...props }: ComponentProps<typeof DialogContent>) {
  return <DialogContent {...props} />
}

/** The dialog that confirmations show in. */
export const modalDialog: ModalAdapter = baseUiComponents({
  Button,
  Dialog,
  DialogContent: ModalContent,
  DialogDescription,
  DialogFooter,
  DialogTitle
})
