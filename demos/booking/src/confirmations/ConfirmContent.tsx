import { AlertDialogContent } from "@buildkitgg/shadcn"
import type { ComponentProps } from "react"

interface ConfirmContentProps extends ComponentProps<typeof AlertDialogContent> {
  showCloseButton?: boolean
}

/**
 * A confirmation's box. Its buttons are its only way out, so it has none to close it in the corner. It also leaves out
 * where the modal manager wants the focus back, which is lost when that was in a menu that has closed. Base UI finds the
 * button that opened the menu.
 */
export function ConfirmContent({
  showCloseButton: _showCloseButton,
  finalFocus: _finalFocus,
  ...content
}: ConfirmContentProps) {
  return <AlertDialogContent {...content} />
}
