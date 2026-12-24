import type { ReactNode } from "react"
import { formatDay, formatTime } from "./format"

export interface StopProps {
  /** What marks it on the line: a dot, an icon or someone's initials. */
  marker: ReactNode
  title: ReactNode
  /** Names the stop for what's under it. */
  titleId?: string | undefined
  /** When it happened, or will. */
  at?: Date | undefined
  /** Whether the stop before it was on the same day, so the day goes without saying. */
  isSameDay?: boolean | undefined
  /** What someone is there for, when nothing has happened yet. */
  detail?: ReactNode
  when?: "past" | "now" | "ahead" | undefined
  /** Whether it was added while someone's looking, so it moves into place. */
  isNew?: boolean | undefined
  children?: ReactNode
}

/** One stop on an invoice's timeline: what happened and when, with anything that belongs to it underneath. */
export function Stop(props: StopProps) {
  const { marker, title, titleId, at, isSameDay = false, detail, when = "past", isNew = false, children } = props
  return (
    <li
      className="stop"
      data-when={when}
      data-new={isNew || undefined}
      aria-current={when === "now" ? "step" : undefined}
    >
      <span className="stop-marker" aria-hidden="true">
        {marker}
      </span>
      <p className="stop-title" id={titleId}>
        {title}
      </p>
      {at ? (
        <time
          className={isSameDay ? "visually-hidden" : "stop-day"}
          dateTime={at.toISOString()}
          title={when === "past" ? formatTime(at) : undefined}
        >
          {formatDay(at)}
        </time>
      ) : (
        detail && <span className="stop-detail">{detail}</span>
      )}
      {children && <div className="stop-body">{children}</div>}
    </li>
  )
}
