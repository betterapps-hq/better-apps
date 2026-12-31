import { Button } from "@buildkitgg/shadcn"
import { CopyIcon, LinkIcon, PencilIcon, PrinterIcon, ScanIcon, ShareIcon, UnlinkIcon } from "lucide-react"
import { Sheet } from "../dialogs/Sheet"
import { copyText } from "../lib/copyText"
import { sendLink } from "../lib/sendLink"
import { OpensByDay } from "./OpensByDay"
import type { FormLink } from "./useFormLinks"

interface LinkSheetProps {
  link: FormLink
  answers: number
  formName: string
  onShowCode: () => void
  onPrint: () => void
  onRename: () => void
  onTurnOff: () => void
  onTurnOn: () => void
  onClose: () => void
}

/** Everything about one short link, on a phone. */
export function LinkSheet({
  link,
  answers,
  formName,
  onShowCode,
  onPrint,
  onRename,
  onTurnOff,
  onTurnOn,
  onClose
}: LinkSheetProps) {
  const { notes, url, address, isOn, opened } = link
  return (
    <Sheet title={notes.name} onClose={onClose} className="link-sheet">
      <p className="link-sheet-address">
        <span className="grow">{address}</span>
        <Button variant="outline" className="button-line" onClick={() => void copyText(url, "Link")}>
          <CopyIcon />
          Copy
        </Button>
      </p>
      <p className="link-sheet-amounts">
        <span>
          <strong>{opened}</strong> {opened === 1 ? "time opened" : "times opened"}
        </span>
        <span>
          <strong>{answers}</strong> {answers === 1 ? "answer" : "answers"}
        </span>
      </p>
      {opened > 0 && (
        <div className="link-sheet-days">
          <OpensByDay link={link} />
          <p className="muted small">Previews in chat apps count too.</p>
        </div>
      )}
      <div className="link-sheet-actions">
        {isOn && (
          <>
            <Button variant="ghost" onClick={() => void sendLink(url, formName)}>
              <ShareIcon />
              Send the link
            </Button>
            <Button variant="ghost" onClick={onShowCode}>
              <ScanIcon />
              Show its code
            </Button>
            <Button variant="ghost" onClick={onPrint}>
              <PrinterIcon />
              Print its poster
            </Button>
          </>
        )}
        <Button variant="ghost" onClick={onRename}>
          <PencilIcon />
          Rename
        </Button>
        {isOn ? (
          <Button variant="ghost" className="is-bad" onClick={onTurnOff}>
            <UnlinkIcon />
            Turn off
          </Button>
        ) : (
          <Button variant="ghost" onClick={onTurnOn}>
            <LinkIcon />
            Turn on
          </Button>
        )}
      </div>
    </Sheet>
  )
}
