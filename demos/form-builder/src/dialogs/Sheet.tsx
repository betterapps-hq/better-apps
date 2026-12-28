import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@buildkitgg/shadcn"
import type { ReactNode } from "react"

interface SheetProps {
  title: ReactNode
  about?: ReactNode
  onClose: () => void
  children: ReactNode
  className?: string
}

/** A dialog in the middle of a computer's screen. On a phone it comes up from the bottom. */
export function Sheet({ title, about, onClose, children, className }: SheetProps) {
  return (
    <Dialog open onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent className={className}>
        <div className="stack gap-2">
          <DialogTitle>{title}</DialogTitle>
          {about && <DialogDescription>{about}</DialogDescription>}
        </div>
        {children}
      </DialogContent>
    </Dialog>
  )
}
