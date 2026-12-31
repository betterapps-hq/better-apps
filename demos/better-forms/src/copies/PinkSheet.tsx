import { WebhookIcon } from "lucide-react"
import type { ReactNode } from "react"
import { Sheet } from "../dialogs/Sheet"

interface PinkSheetProps {
  title: string
  onClose: () => void
  children: ReactNode
}

/** A dialog about a copy for another app, with a pink top like the copy itself. */
export function PinkSheet({ title, onClose, children }: PinkSheetProps) {
  return (
    <Sheet
      className="pink-sheet"
      title={
        <span className="pink-sheet-title">
          <WebhookIcon aria-hidden="true" />
          {title}
        </span>
      }
      onClose={onClose}
    >
      {children}
    </Sheet>
  )
}
