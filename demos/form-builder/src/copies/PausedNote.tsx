import { Button } from "@buildkitgg/shadcn"
import { CirclePauseIcon, RefreshCwIcon } from "lucide-react"
import { useDates } from "../lib/useDates"
import { useNow } from "../lib/useNow"
import type { AppCopies } from "./useAppCopies"
import type { CopyApp } from "./webhooks"

interface PausedNoteProps {
  app: CopyApp
  list: AppCopies
  isBusy: boolean
  onTurnOn: () => void
}

/** Says that an app gets nothing until someone turns it on, and then that it's catching up. */
export function PausedNote({ app, list, isBusy, onTurnOn }: PausedNoteProps) {
  const dates = useDates()
  const now = useNow()
  const { waiting, toGo, isResumed } = list
  const them = (amount: number) => (amount === 1 ? "the one" : `the ${amount.toLocaleString("en-US")}`)
  if (app.status !== "enabled") {
    const since = app.failingSince && dates.ago(new Date(app.failingSince), now)
    const why = {
      failing: since
        ? `Paused, because nothing has arrived since ${since}`
        : "Paused, because nothing arrived for days",
      gone: "Paused, because the app said it isn’t there anymore"
    }
    return (
      <div className="paused-note is-bad">
        <CirclePauseIcon className="icon" />
        <div className="stack grow">
          <strong>{app.statusReason ? why[app.statusReason] : "Paused"}</strong>
          <span>
            Turn it on when the app works again.
            {waiting > 0 && ` We’ll send ${them(waiting)} that ${waiting === 1 ? "is" : "are"} missing.`}
          </span>
        </div>
        <Button aria-disabled={isBusy} onClick={onTurnOn}>
          Turn it on
        </Button>
      </div>
    )
  }
  return (
    isResumed && (
      <output className="paused-note is-good">
        <RefreshCwIcon className="icon" />
        <span className="stack grow">
          <strong>It’s on again</strong>
          <span>
            {toGo > 0
              ? `We’re sending ${them(toGo)} that ${toGo === 1 ? "was" : "were"} missing.`
              : "Everything that was missing arrived."}
          </span>
        </span>
      </output>
    )
  )
}
