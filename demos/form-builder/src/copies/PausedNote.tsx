import { Button } from "@buildkitgg/shadcn"
import { CirclePauseIcon, RefreshCwIcon } from "lucide-react"
import { useDates } from "../lib/useDates"
import { useNow } from "../lib/useNow"
import { withMore } from "./troubleWords"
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
  const { waiting, hasMoreMissing, toGo, hasMoreToGo, isResumed } = list
  const them = (amount: number, hasMore: boolean, [one, more]: [string, string]) =>
    amount === 1 && !hasMore ? `the one that ${one} missing` : `the ${withMore(amount, hasMore)} that ${more} missing`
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
            {waiting > 0 && ` We’ll send ${them(waiting, hasMoreMissing, ["is", "are"])}.`}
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
              ? `We’re sending ${them(toGo, hasMoreToGo, ["was", "were"])}.`
              : "Everything that was missing arrived."}
          </span>
        </span>
      </output>
    )
  )
}
