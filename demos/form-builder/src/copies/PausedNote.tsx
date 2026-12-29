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

/**
 * Says that an app gets nothing until someone turns it on, and then that it's catching up. New answers wait for a paused
 * one, and one that said it's gone never gets them.
 */
export function PausedNote({ app, list, isBusy, onTurnOn }: PausedNoteProps) {
  const dates = useDates()
  const now = useNow()
  const { toGo, hasMoreToGo, isResumed } = list
  const them = (amount: number, hasMore: boolean, [one, more]: [string, string]) =>
    amount === 1 && !hasMore ? `the one that ${one} missing` : `the ${withMore(amount, hasMore)} that ${more} missing`
  if (app.status !== "enabled") {
    const isPaused = app.status === "paused"
    const since = app.failingSince && dates.ago(new Date(app.failingSince), now)
    const why = {
      failing: since ? `, because nothing has arrived since ${since}` : ", because nothing arrived for days",
      gone: ", because the app said it isn’t there anymore"
    }
    const state = isPaused ? "Paused" : "Turned off"
    return (
      <div className="paused-note is-bad">
        <CirclePauseIcon className="icon" />
        <div className="stack grow">
          <strong>{`${state}${app.statusReason ? why[app.statusReason] : ""}`}</strong>
          <span>
            Turn it on when the app works again.
            {!isPaused && " It won’t get answers that come in before that."}
            {app.pendingCount > 0 && ` We’ll send ${them(app.pendingCount, false, ["is", "are"])}.`}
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
