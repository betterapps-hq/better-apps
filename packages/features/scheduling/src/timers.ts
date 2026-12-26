// When an event's timer runs next. It has one, for whatever comes first.
import { changeEvent, send, type Draft } from "./change.js"
import type { LoadedSeries } from "./load.js"
import { minute } from "./localTime.js"
import type { Reminder } from "./records.js"
import type { EventRow } from "./schema.js"
import { waitlistCloses } from "./waitlistTime.js"

type Timed = Pick<EventRow, "startTime" | "endTime" | "settings">

export const momentOfReminder = ({ startTime, endTime }: Timed, reminder: Reminder) =>
  reminder.minutesBeforeEvent === undefined
    ? endTime.getTime() + reminder.minutesAfterEvent * minute
    : startTime.getTime() - reminder.minutesBeforeEvent * minute

/** What an event's timer goes by. */
type HasTimer = { event: EventRow; series: Pick<LoadedSeries, "series"> | null }

/** What's due next for an event after some moment: a reminder, or the end of its waitlist. */
export function nextDue({ event, series }: HasTimer, after: Date): Date | null {
  // A series as a whole has one waitlist, which the series closes.
  const closes = series?.series.bookedAsWhole ? null : waitlistCloses({ event, series })
  const reminders = event.settings.reminders.map((one) => momentOfReminder(event, one))
  const ahead = [...reminders, ...(closes ? [closes.getTime()] : [])].filter((time) => time > after.getTime())
  return ahead.length === 0 ? null : new Date(Math.min(...ahead))
}

export function sendWhenDue(draft: Draft, { id }: EventRow, dueAt: Date | null): void {
  if (dueAt) {
    send(draft, "event.due", { eventId: id, dueAt }, { availableAt: dueAt, isInternal: true })
  }
}

/**
 * Whether a timer's moment has come, and it hasn't run yet. It still does what was due then, and sets the next one, so
 * a change in between leaves it alone.
 */
export const isDue = (nextDueAt: Date | null, now: Date): boolean => nextDueAt !== null && nextDueAt <= now

/**
 * Sets an event's one timer for whatever is due first. One that was set before does nothing once this says otherwise.
 */
export function setTimer(draft: Draft, loaded: HasTimer): void {
  const { event } = loaded
  const { now } = draft.engine
  if (event.status === "scheduled" && isDue(event.nextDueAt, now)) {
    return
  }
  const nextDueAt = event.status === "scheduled" ? nextDue(loaded, now) : null
  if (nextDueAt?.getTime() === event.nextDueAt?.getTime()) {
    return
  }
  changeEvent(draft, event, { nextDueAt, updatedAt: event.updatedAt })
  sendWhenDue(draft, event, nextDueAt)
}
