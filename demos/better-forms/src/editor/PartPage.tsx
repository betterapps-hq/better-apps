import { Button, Dialog, DialogContent, DialogTitle } from "@buildkitgg/shadcn"
import { ChevronLeftIcon } from "lucide-react"
import type { ReactNode } from "react"

interface PartPageProps {
  title: string
  onClose: () => void
  /** What else can be done with it. */
  menu?: ReactNode
  children: ReactNode
}

/** A part of the form on a page of its own, where a phone has no room to open it in the list. */
export function PartPage({ title, onClose, menu, children }: PartPageProps) {
  return (
    <Dialog open onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent className="part-page" showCloseButton={false}>
        <header className="part-bar">
          <Button variant="ghost" className="button-quiet button-icon" aria-label="Back to the form" onClick={onClose}>
            <ChevronLeftIcon />
          </Button>
          <DialogTitle>{title}</DialogTitle>
          {menu}
        </header>
        <div className="part-body">
          {children}
          <Button className="button-wide button-big" onClick={onClose}>
            Done
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
