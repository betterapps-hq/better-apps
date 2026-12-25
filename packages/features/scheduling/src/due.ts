// What scheduling does by itself once something is due: it sends reminders, and ends requests, places that are held for
// someone, and waitlists. Each of these can come twice, or late, so it looks at what's there now.
import { byRule, changeEvent, logEvent, send } from "./change.js"
import { endPlaces } from "./endPlaces.js"
import { findIn, type Engine } from "./engine.js"
import type { SchedulingEventData } from "./events.js"
import { isWhole, loadAround, loadBooking, loadEvent, loadPeople, loadSeries, peopleIn, readDirectory } from "./load.js"
import { makeChange } from "./makeChange.js"
import { aboutEvent } from "./messages.js"
import { watch } from "./places.js"
import type { Reminder } from "./records.js"
import { eventModel, type EventRow } from "./schema.js"
import { momentOfReminder, nextDue, sendWhenDue } from "./timers.js"
import { closeClass, closeDates, endWaiting } from "./waitlist.js"
import { endMember } from "./wholeClass.js"

/** Sends an event's reminders that are due, closes its waitlist when that's due, and sets the timer for what's next. */
export async function runTimer(engine: Engine, { eventId, dueAt }: SchedulingEventData["event.due"]): Promise<void> {
  const due = new Date(dueAt)
  await makeChange(engine, async (draft) => {
    const loaded = await loadEvent(engine, eventId)
    if (loaded?.event.status !== "scheduled" || loaded.event.nextDueAt?.getTime() !== due.getTime()) {
      return
    }
    const { event } = loaded
    // Someone can move the event at this moment. This has its number then too, so one of the two starts over.
    logEvent(draft, event, "due")
    if (loaded.crowd.late > 0) {
      send(draft, "waitlist.continue", { eventIds: [event.id] }, { isInternal: true })
    }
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
    const next = nextDue(loaded, due)
    changeEvent(draft, event, { nextDueAt: next, updatedAt: event.updatedAt })
    sendWhenDue(draft, event, next)
  })
}

/** Runs a request's timer. It does nothing for one that was answered, or that has another time to answer by. */
export async function expireRequest(
  engine: Engine,
  { bookingId }: SchedulingEventData["request.expire"]
): Promise<void> {
  await makeChange(engine, async (draft) => {
    const loaded = await loadBooking(engine, bookingId)
    const dates = loaded?.events.filter(({ ranOut }) => ranOut === "pending") ?? []
    if (loaded && dates.length > 0) {
      const directory = await readDirectory(engine, peopleIn(loaded.events))
      const ruled = byRule(draft, "noAnswer")
      if (isWhole(loaded.booking)) {
        endMember(ruled, { ...loaded, directory }, { status: "declined", reason: null })
        return
      }
      await endPlaces(ruled, [{ ...loaded, directory, dates }], { status: "declined", reason: null })
    }
  })
}

/** Runs the timer of a place that's held for someone. When they didn't say yes, whoever is next gets it. */
export async function expireOffer(engine: Engine, { bookingId }: SchedulingEventData["offer.expire"]): Promise<void> {
  await makeChange(engine, async (draft) => {
    const own = await loadBooking(engine, bookingId)
    if (own?.events.some(({ ranOut }) => ranOut === "offered")) {
      endWaiting(draft, own, await readDirectory(engine, peopleIn(own.events)))
    }
  })
}

/** Goes on with a waitlist: it gives places that are still free to whoever is next, or tells people that it closed. */
export async function continueWaitlist(engine: Engine, on: SchedulingEventData["waitlist.continue"]): Promise<void> {
  await makeChange(engine, async (draft) => {
    if ("seriesId" in on) {
      const [loaded] = await loadSeries(engine, [on.seriesId])
      if (loaded?.series.status !== "scheduled" || !loaded.crowd) {
        return
      }
      draft.waitedFor.classes.set(on.seriesId, loaded)
      if (loaded.crowd.late > 0) {
        await closeClass(draft, loaded)
      }
      return
    }
    const rows = await findIn<EventRow>(engine.db, eventModel, "id", on.eventIds)
    const dates = (await loadAround(engine, rows)).filter(({ event }) => event.status === "scheduled")
    dates.forEach((loaded) => watch(draft, loaded))
    await closeDates(draft, dates)
  })
}
