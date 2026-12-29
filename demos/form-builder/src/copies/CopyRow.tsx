import { Link } from "@tanstack/react-router"
import {
  CircleCheckIcon,
  CircleXIcon,
  HourglassIcon,
  LoaderCircleIcon,
  RotateCwIcon,
  type LucideIcon
} from "lucide-react"
import { useDates } from "../lib/useDates"
import { useIsNarrow } from "../lib/useIsNarrow"
import { useNow } from "../lib/useNow"
import { describeCopy, endOf, isJustThere, type CopyState } from "./copyState"
import type { ListedCopy } from "./useAppCopies"
import { isForAllForms, type CopyApp } from "./webhooks"

const looks: Record<CopyState, { icon: LucideIcon; words: string; className: string }> = {
  arrived: { icon: CircleCheckIcon, words: "Arrived", className: "is-good" },
  missing: { icon: RotateCwIcon, words: "Hasn’t arrived", className: "is-bad" },
  stopped: { icon: CircleXIcon, words: "Hasn’t arrived", className: "is-bad" },
  sending: { icon: LoaderCircleIcon, words: "Sending", className: "is-pen" },
  waiting: { icon: HourglassIcon, words: "Waiting", className: "" }
}

export const copyRowId = (id: string) => `copy-${id}`

interface CopyRowProps extends ListedCopy {
  app: CopyApp
  isOpen: boolean
  /** Whether it was missing until someone turned the app on, so what matters is how it's getting on. */
  isResumed: boolean
}

/** One copy in short, which opens it. */
export function CopyRow({ app, copy, state, about: subjects, isOpen, isResumed }: CopyRowProps) {
  const dates = useDates()
  const now = useNow()
  const isNarrow = useIsNarrow()
  const { icon: Icon, words, className } = looks[state]
  const { title, about } = describeCopy(copy, subjects, isForAllForms(app))
  const { timestamp, isTest } = copy.event
  const sent = new Date(timestamp)
  const isOff = app.status !== "enabled"
  // A test is never tried again, so it isn't late.
  const lateWords = isTest ? "Didn’t arrive" : words
  const isLate = !isOff && !isResumed && (state === "missing" || state === "stopped")
  const isNews = !isResumed && isJustThere(copy, now)
  const time = dates.isSameDay(sent, now) ? dates.time(sent) : dates.when(sent, now)
  const progress = state === "arrived" && copy.lastAttempt ? `Arrived at ${dates.time(endOf(copy.lastAttempt))}` : words
  return (
    <Link
      from="/forms/$formId/copies/$appId"
      to="."
      search={{ copy: copy.id }}
      resetScroll={isNarrow}
      replace={!isNarrow}
      id={copyRowId(copy.id)}
      className={`copy-row ${isOpen && !isNarrow ? "is-open" : ""}`}
      aria-current={isOpen && !isNarrow}
    >
      <Icon className={`copy-icon ${className}`} aria-hidden="true" />
      <span className="copy-row-words">
        <strong className="in-pen one-line">{title}</strong>
        <span className="muted one-line">{about}</span>
      </span>
      {isLate && <span className="pill is-bad">{lateWords}</span>}
      {isNews && <span className="pill is-good has-dot">Just arrived</span>}
      {!isLate && !isNews && !isResumed && <span className="visually-hidden">{words}</span>}
      <span className="copy-row-time muted">{isResumed ? progress : time}</span>
    </Link>
  )
}
