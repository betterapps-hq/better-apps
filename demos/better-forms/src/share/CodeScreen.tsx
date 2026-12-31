import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@buildkitgg/shadcn"
import { QrCode } from "./QrCode"
import type { FormLink } from "./useFormLinks"

interface CodeScreenProps {
  title: string
  link: Pick<FormLink, "url" | "address">
  onClose: () => void
}

/** A QR code as large as the screen, for someone standing across the table. */
export function CodeScreen({ title, link: { url, address }, onClose }: CodeScreenProps) {
  return (
    <Dialog open onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent className="code-screen">
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>Point your camera here</DialogDescription>
        <div className="code-paper">
          <QrCode url={url} address={address} />
        </div>
        <p className="code-address">{address}</p>
      </DialogContent>
    </Dialog>
  )
}
