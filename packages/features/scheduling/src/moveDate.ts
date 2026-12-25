// Moving a place in a class to another of its dates.
import { isStaff, openEvent, type OpenBooking } from "./access.js"
import { accountOf, placesOfOne } from "./alreadyIn.js"
import { dateIn } from "./bookingChange.js"
import { create, logEvent, type Draft } from "./change.js"
import { isPresent } from "./engine.js"
import { SchedulingError } from "./errors.js"
import { requireBooking } from "./getAvailability.js"
import type { Parsed } from "./inputs.js"
import { byStart, isPartOfIt, loadEvent, type BookedEvent } from "./load.js"
import { statusBefore } from "./messages.js"
import { refuse, whyNotJoin, whyNotReschedule } from "./notice.js"
import { numberRow, readNumbers } from "./numbers.js"
import { holdOf, movePlaces, placeAt } from "./places.js"
import { askHosts, confirmPlace, waitingIn } from "./requests.js"
import { attendeeModel } from "./schema.js"
import { tellMoved } from "./tellMoved.js"

/** Takes away what a booking had on a date before it was given up, since it gets that date again. */
function forget(draft: Draft, opened: OpenBooking, old: BookedEvent): void {
  const { userId, busyNumber, id } = old.place
  draft.first.push({ type: "deleteMany", model: attendeeModel, where: [{ field: "id", value: id }] })
  if (userId !== null && busyNumber !== null) {
    create(draft, attendeeModel, numberRow(userId, busyNumber, draft.engine.now))
  }
  const index = opened.events.indexOf(old)
  opened.events.splice(index, 1)
  opened.standings.splice(index, 1)
}

/** Moves one date of a booking to another date of the same series, which is held to what a new booking would be. */
export async function moveToDate(
  draft: Draft,
  opened: OpenBooking,
  {
    eventId,
    toEventId,
    startTime,
    reason: typed,
    allowConflicts = false
  }: Parsed<"rescheduleBooking"> & {
    toEventId: string
  }
): Promise<void> {
  const { engine } = draft
  const { now } = engine
  const { loaded, standing } = dateIn(opened, eventId)
  const { event, booking } = loaded
  if (toEventId === eventId) {
    return
  }
  const refusal = whyNotReschedule(loaded, { now, isStaff: isStaff(standing) })
  if (refusal) {
    refuse(refusal)
  }
  const target = await openEvent(engine, toEventId)
  if (event.seriesId === null || target.loaded.event.seriesId !== event.seriesId) {
    throw new SchedulingError("CONFLICT", "That isn't a date of the same class. Cancel this one and book that instead.")
  }
  requireBooking(engine, target)
  const isByStaff = isStaff(target.standing)
  const account = await accountOf(engine, booking)
  const [there] = await Promise.all([
    loadEvent(engine, toEventId, placesOfOne(engine, account)),
    readNumbers(draft, [booking.userId].filter(isPresent))
  ])
  const had = opened.events.find((one) => one.event.id === toEventId)
  if (!there || there.place || (had && isPartOfIt(had.place))) {
    throw new SchedulingError("CONFLICT", "They already have a place on that date.")
  }
  if (startTime && startTime.getTime() !== there.event.startTime.getTime()) {
    throw new SchedulingError("CONFLICT", "That date was moved to another time. Look at it again, then pick one.")
  }
  const whyNot = whyNotJoin(there, { now, isStaff: isByStaff })
  const isLetIn = whyNot?.code === "FULL" && allowConflicts && isByStaff && there.crowd.taken < there.crowd.most
  if (whyNot && !isLetIn) {
    refuse(whyNot)
  }

  const reason = typed ?? null
  const isByBooker = draft.by.changedBy === "attendee"
  const status = statusBefore(loaded)
  const before = { previousEventId: event.id, previousStartTime: event.startTime, previousEndTime: event.endTime }
  const hold = holdOf(there)
  const waiting = waitingIn(opened, loaded)
  const moved = movePlaces(draft, loaded, there, { people: [], isThere: () => false, reason })
  // A host agrees to a date by picking it.
  const needsAnswer = there.event.settings.requiresConfirmation && !isByStaff
  if (needsAnswer) {
    askHosts(draft, [{ loaded: moved, others: hold }], waiting)
  } else {
    confirmPlace(draft, moved)
  }
  placeAt(draft, moved, { reason, isByBooker })
  logEvent(draft, event, "left", { bookingId: booking.id })
  logEvent(draft, there.event, "rescheduled", { bookingId: booking.id, details: { previousEventId: event.id } })

  const { isBooker, hasAccount } = standing
  const index = opened.events.indexOf(loaded)
  opened.events[index] = moved
  opened.standings[index] = { ...target.standing, isBooker, hasAccount }
  if (had) {
    forget(draft, opened, had)
  }
  const inOrder = opened.events
    .map((one, at) => ({ one, standing: opened.standings[at]! }))
    .sort((a, b) => byStart(a.one, b.one))
  opened.events = inOrder.map(({ one }) => one)
  opened.standings = inOrder.map((one) => one.standing)
  target.directory.users.forEach((user, id) => opened.directory.users.set(id, user))
  target.directory.schedules.forEach((schedule, id) => opened.directory.schedules.set(id, schedule))
  const asked = needsAnswer ? [moved, ...waiting] : []
  tellMoved(draft, opened, { moved, before, status, asked, reason, people: [] })
}
