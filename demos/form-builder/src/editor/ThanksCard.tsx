import { CheckCheckIcon } from "lucide-react"
import { rowId, thanksId } from "./ids"
import { PartPage } from "./PartPage"
import { ThanksSettings } from "./ThanksSettings"
import { useFormDraft } from "./useFormDraft"
import type { OpenParts } from "./useOpenPart"

interface ThanksCardProps {
  parts: OpenParts
  isPhone: boolean
}

/** The page after the form, under its questions. */
export function ThanksCard({ parts: { open, openPart, close }, isPhone }: ThanksCardProps) {
  const { allowsChanges } = useFormDraft().draft.thanks
  const isOpen = open?.id === thanksId
  if (isOpen && !isPhone) {
    return (
      <div className="sheet-card thanks-open is-open">
        <span className="tile is-pen" aria-hidden="true">
          <CheckCheckIcon />
        </span>
        <ThanksSettings />
      </div>
    )
  }
  return (
    <div className="sheet-card">
      <button type="button" id={rowId(thanksId)} className="thanks-row" onClick={() => openPart(thanksId)}>
        <span className="tile" aria-hidden="true">
          <CheckCheckIcon />
        </span>
        <span className="question-name">Thank-you page</span>
        <span className="question-kind">
          {allowsChanges ? "People can change their answer" : "People can’t change their answer"}
        </span>
      </button>
      {isOpen && (
        <PartPage title="Thank-you page" onClose={close}>
          <ThanksSettings />
        </PartPage>
      )}
    </div>
  )
}
