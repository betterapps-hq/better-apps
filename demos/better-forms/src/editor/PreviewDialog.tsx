import { Button, Dialog, DialogContent, DialogTitle } from "@buildkitgg/shadcn"
import { XIcon } from "lucide-react"
import { PageScroller } from "../components/PageScroller"
import { PreviewPage } from "./PreviewPage"

/** The form with what isn't published yet, over the whole screen, where there's no room for it beside the editor. */
export function PreviewDialog({ onClose }: { onClose: () => void }) {
  return (
    <Dialog open onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent className="part-page preview-dialog" showCloseButton={false}>
        <header className="part-bar">
          <Button variant="ghost" className="button-quiet button-icon" aria-label="Close" onClick={onClose}>
            <XIcon />
          </Button>
          <DialogTitle>With your changes</DialogTitle>
        </header>
        <PageScroller>
          <PreviewPage marked={undefined} />
        </PageScroller>
      </DialogContent>
    </Dialog>
  )
}
