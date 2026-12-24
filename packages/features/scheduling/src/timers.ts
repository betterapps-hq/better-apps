import { changeEvent, log, makeChange, send, type Draft } from "./change.js"
import type { Engine } from "./engine.js"
import { loadEvent, loadPeople, peopleIn, readDirectory } from "./load.js"
import { minute } from "./localTime.js"
import { aboutEvent } from "./messages.js"
import type { Reminder } from "./records.js"
import { eventModel, type EventRow } from "./schema.js"

type Timed = Pick<EventRow, "startTime" | "endTime" | "settings">

const momentOfReminder = ({ startTime, endTime }: Timed, reminder: Reminder) =>
  reminder.minutesBeforeEvent === undefined
    ? endTime.getTime() + reminder.minutesAfterEvent * minute
    : startTime.getTime() - reminder.minutesBeforeEvent * minute

/** When the next reminder of an event is due, after some moment. */
function nextReminder(event: Timed, after: number): Date | null {
  const ahead = event.settings.reminders.map((one) => momentOfReminder(event, one)).filter((time) => time > after)
  return ahead.length === 0 ? null : new Date(Math.min(...ahead))
}

function sendWhenDue(draft: Draft, { id }: EventRow, dueAt: Date | null): void {
  if (dueAt) {
    send(draft, "event.due", { eventId: id, dueAt }, { availableAt: dueAt, isInternal: true })
  }
}

/** Sets an event's one timer for whatever is due first. One that was set before does nothing once this says otherwise. */
export function setTimer(draft: Draft, event: EventRow): void {
  const nextDueAt = event.status === "scheduled" ? nextReminder(event, draft.engine.now.getTime()) : null
  if (nextDueAt?.getTime() === event.nextDueAt?.getTime()) {
    return
  }
  changeEvent(draft, event, { nextDueAt, updatedAt: event.updatedAt })
  sendWhenDue(draft, event, nextDueAt)
}

/** Sends the reminders that are due, and sets the timer for the next one. */
export async function runTimer(engine: Engine, { eventId, dueAt }: { eventId: string; dueAt: string }): Promise<void> {
  const due = new Date(dueAt)
  await makeChange(engine, async (draft) => {
    const loaded = await loadEvent(engine, eventId)
    if (loaded?.event.status !== "scheduled" || loaded.event.nextDueAt?.getTime() !== due.getTime()) {
      return
    }
    const { event } = loaded
    log(draft, `event:${event.id}:due:${due.toISOString()}`, { type: "due", eventId: event.id })
    // Until a host has said yes, there's nothing to remind anyone of.
    const isRequest = loaded.hosts.some(({ answerBy }) => answerBy !== null)
    // Nobody needs to hear that something is about to start once it has.
    const isUseful = ({ minutesBeforeEvent }: Reminder) =>
      !isRequest && (minutesBeforeEvent === undefined || event.startTime > engine.now)
    const reminders = event.settings.reminders.filter(
      (reminder) => momentOfReminder(event, reminder) === due.getTime() && isUseful(reminder)
    )
    if (reminders.length > 0) {
      const [directory, people] = await Promise.all([
        readDirectory(engine, peopleIn([loaded])),
        loadPeople(engine, loaded, ["confirmed", "invited"])
      ])
      const about = aboutEvent(engine, loaded, directory, people)
      reminders.forEach((reminder) => send(draft, "event.reminder", { ...about, reminder }))
    }
    const next = nextReminder(event, due.getTime())
    // Someone can move the event at this moment, and then the timer they set is the one that counts.
    draft.first.push({
      type: "updateMany",
      model: eventModel,
      where: [
        { field: "id", value: event.id },
        { field: "nextDueAt", value: due }
      ],
      update: { nextDueAt: next }
    })
    sendWhenDue(draft, event, next)
  })
}
