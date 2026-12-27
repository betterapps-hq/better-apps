import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerTitle
} from "@buildkitgg/shadcn"
import { useMediaQuery } from "@mantine/hooks"
import type { ReactNode, RefObject } from "react"

interface PanelProps {
  title: string
  about?: ReactNode
  /** How wide it is where there's room. */
  size?: "narrow" | "medium" | "wide"
  /** What someone starts with. Otherwise it's the first thing in it. */
  initialFocus?: RefObject<HTMLElement | null>
  onClose: () => void
  children: ReactNode
}

/** Something to fill in or read over the page. On a phone it comes up from the bottom, and goes with a swipe down. */
export function Panel({ title, about, size = "medium", initialFocus, onClose, children }: PanelProps) {
  // It only ever opens in the browser, so it knows right away.
  const isPhone = useMediaQuery("(max-width: 47.99rem)", false, { getInitialValueInEffect: false })
  const onOpenChange = (isOpen: boolean) => !isOpen && onClose()
  if (isPhone) {
    return (
      <Drawer open onOpenChange={onOpenChange} showSwipeHandle>
        <DrawerContent className="panel-sheet">
          <div className="panel-scroll">
            <div className="stack gap-2">
              <DrawerTitle>{title}</DrawerTitle>
              {about && <DrawerDescription>{about}</DrawerDescription>}
            </div>
            {children}
            {/* For a screen reader, which has no swipe. */}
            <DrawerClose className="visually-hidden">Close</DrawerClose>
          </div>
        </DrawerContent>
      </Drawer>
    )
  }
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="panel" data-size={size} initialFocus={initialFocus}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {about && <DialogDescription>{about}</DialogDescription>}
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  )
}
