import { Button } from "@buildkitgg/shadcn"
import { ChevronDownIcon, ChevronLeftIcon, ChevronUpIcon, CircleCheckIcon, RotateCwIcon } from "lucide-react"
import { useEffect, useId, useRef, useState } from "react"
import { useDates } from "../lib/useDates"
import { useIsNarrow } from "../lib/useIsNarrow"
import { useNow } from "../lib/useNow"
import { useRefusal } from "../lib/useRefusal"
import { describeAttempt } from "./attemptWords"
import { describeCopy } from "./copyState"
import { copyWords } from "./copyWords"
import type { ListedCopy } from "./useAppCopies"
import { isForAllForms, nameOf, useWebhookDelivery, type CopyApp } from "./webhooks"

/** What stands at the top of a copy, where the answer has its number. */
function numberOf({ copy, about: { answer } }: ListedCopy): string {
  if (copy.event.isTest) {
    return "Test"
  }
  return answer ? `No. ${answer.number}` : ""
}

interface CopyStageProps extends ListedCopy {
  app: CopyApp
  /** Whether someone opened it, which on a phone puts it in the list's place. */
  isOpened: boolean
  onClose: () => void
}

/** One copy: every time it was tried, and what was sent. */
export function CopyStage({ app, isOpened, onClose, ...shown }: CopyStageProps) {
  const { copy: listed, state, about: subjects } = shown
  const {
    delivery,
    attempts,
    state: reading,
    refresh,
    hasMore,
    loadMore,
    resend,
    isPending,
    writeError
  } = useWebhookDelivery(listed.id)
  const dates = useDates()
  const now = useNow()
  const isNarrow = useIsNarrow()
  const heading = useRef<HTMLHeadingElement>(null)
  const [isShown, setShown] = useState(false)
  const payloadId = useId()
  useRefusal(writeError)

  // It takes the list's place on a phone, so whoever listens hears what opened.
  useEffect(() => {
    if (isNarrow && isOpened) {
      heading.current?.focus()
    }
  }, [isNarrow, isOpened])

  const name = nameOf(app)
  const copy = delivery ?? listed
  const { title } = describeCopy(listed, subjects, isForAllForms(app))
  const photoUrl = subjects.answer?.photoUrl
  const words = copyWords({
    app,
    copy,
    state,
    attempts,
    isAlone: isNarrow,
    dates,
    now
  })
  // On which try it arrived, and over how many days we tried, only the tries themselves say.
  const isKnown = attempts.length > 0 || copy.attemptCount <= 1 || state === "missing" || state === "waiting"
  // While nothing arrives at the app, only the app itself says when we try again.
  const nextTry = state === "missing" ? (copy.nextAttemptTime ?? app.nextAttemptTime) : null
  const isSending = isPending(listed.id)
  const canSend = app.status === "enabled" && state !== "sending"

  const sendAgain = canSend && (
    <Button
      className={`button-on-stage ${state === "arrived" ? "" : "is-filled"} ${isNarrow ? "button-wide button-big" : ""}`}
      aria-disabled={isSending}
      onClick={() => void resend()}
    >
      <RotateCwIcon className={isSending ? "is-turning" : ""} />
      {isSending ? "Sending it" : "Send again"}
    </Button>
  )
  const about = isKnown && (
    <>
      <h3 className="copy-heading">{words.heading}</h3>
      {words.help && <p>{words.help}</p>}
    </>
  )
  return (
    <aside className="side-stage answer-stage" aria-label="Open copy">
      <div className="answer-stage-in">
        <header className="answer-bar">
          <Button
            className="button-on-stage button-icon answer-back"
            aria-label={`All copies for ${name}`}
            onClick={onClose}
          >
            <ChevronLeftIcon />
          </Button>
          <div className="grow">
            <h2 ref={heading} className="answer-sender one-line" tabIndex={-1}>
              {title}
            </h2>
            {!isNarrow && <p>{isKnown ? words.stage : "\u00A0"}</p>}
          </div>
          {!isNarrow && sendAgain}
        </header>
        {/* A long one scrolls beside the list, also with the keyboard. */}
        <section className="answer-ticket" aria-label="How it’s getting on" {...(isNarrow ? {} : { tabIndex: 0 })}>
          {isNarrow && (
            <div className="copy-about">
              {about}
              {sendAgain}
            </div>
          )}
          <article className="ticket is-pink" aria-label={`Copy for ${name}`}>
            <header className="ticket-top">
              <span className="ticket-number">{numberOf(shown)}</span>
              <span className="one-line">Copy for {name}</span>
            </header>
            {photoUrl && !isNarrow && <img className="ticket-cover" src={photoUrl} alt={`From ${title}`} />}
            <div className="copy-tries">
              {attempts.length === 0 && copy.attemptCount > 0 && reading === "error" && (
                <>
                  <p>Its tries didn’t load.</p>
                  <Button variant="link" className="text-link" onClick={() => void refresh()}>
                    Try again
                  </Button>
                </>
              )}
              {isNarrow ? isKnown && <h3 className="copy-heading">{words.stage}</h3> : about}
              <ol className="tries">
                {nextTry && (
                  <li className="is-next">
                    <strong>Next try</strong>
                    <span>{dates.when(new Date(nextTry), now)}</span>
                  </li>
                )}
                {attempts.map((attempt) => (
                  <li key={attempt.id} className={attempt.status === "delivered" ? "is-arrived" : ""}>
                    {attempt.status === "delivered" && <CircleCheckIcon aria-hidden="true" />}
                    <span>{describeAttempt(attempt)}</span>
                    <span>{dates.when(new Date(attempt.startTime), now)}</span>
                  </li>
                ))}
              </ol>
              {hasMore && (
                <Button variant="link" className="text-link" onClick={() => void loadMore()}>
                  Show earlier tries
                </Button>
              )}
            </div>
            <footer className="copy-sent">
              <Button
                variant="ghost"
                className="copy-sent-button"
                aria-expanded={isShown}
                aria-controls={payloadId}
                onClick={() => setShown(!isShown)}
              >
                What we sent
                <span className="copy-sent-show">
                  {isShown ? "Hide" : "Show"}
                  {isShown ? <ChevronUpIcon /> : <ChevronDownIcon />}
                </span>
              </Button>
              <div id={payloadId} hidden={!isShown}>
                {delivery && <pre>{JSON.stringify(delivery.payload, null, 2)}</pre>}
              </div>
            </footer>
          </article>
        </section>
      </div>
    </aside>
  )
}
