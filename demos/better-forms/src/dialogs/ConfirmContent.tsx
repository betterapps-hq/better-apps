import { AlertDialogContent } from "@buildkitgg/shadcn"
import type { ComponentProps } from "react"

interface ConfirmContentProps extends ComponentProps<typeof AlertDialogContent> {
  showCloseButton?: boolean
}

/** A confirmation's box. Its buttons are its only way out, so it has none to close it in the corner. */
export function ConfirmContent({ showCloseButton: _showCloseButton, ...content }: ConfirmContentProps) {
  return <AlertDialogContent {...content} />
}
