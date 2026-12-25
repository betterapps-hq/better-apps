// What someone says to an invitation, or to a host who asks for another time.
import { whoActs, type OpenBooking, type ShownBooking, type Standing } from "./access.js"
import { byForDate, changeOpened, dateIn } from "./bookingChange.js"
import { changeBooking, changePlace, logEvent, logSeries, send, type Draft } from "./change.js"
import type { Config } from "./config.js"
import { engineOf, isPresent, requireActor, type Context, type Engine } from "./engine.js"
import { forbid, refuseInput, SchedulingError } from "./errors.js"
import type { Parsed } from "./inputs.js"
import { classOf, isMovedAlone, isPartOfIt, requestIn, type BookedEvent, type LoadedSeries } from "./load.js"
import { aboutBooking } from "./messages.js"
import { hasStarted, refuse } from "./notice.js"
import { readNumbers } from "./numbers.js"
import { clearRequest, comeIn, stayOut, takeOwnNumber } from "./places.js"
import { isSameProposal, proposedIn, readProposal, toProposed } from "./proposal.js"
import { answerForClass, whyNotIn } from "./wholeClass.js"

type Answered = Omit<Parsed<"answerInvitation">, "bookingId" | "key">

/** Whether an answer can still be given for a date. */
const isAhead = (loaded: BookedEvent, now: Date) =>
  loaded.event.status === "scheduled" && isPartOfIt(loaded.place) && !hasStarted(loaded, now)

function requireOpen(loaded: BookedEvent, now: Date): void {
  if (loaded.event.status === "cancelled" || !isPartOfIt(loaded.place)) {
    throw new SchedulingError("CONFLICT", "This was cancelled, so there's nothing to answer.")
  }
  if (hasStarted(loaded, now)) {
    refuse({ code: "CLOSED", message: "This has already started." })
  }
}

/** Whether there's a seat for someone who says yes. Without a `capacity`, people come along with whoever booked. */
const hasSeat = ({ event, crowd }: BookedEvent) => crowd.taken < (event.settings.capacity ?? crowd.most)

/** Saves an answer for some dates of a booking, with one message about the ones it changes. */
async function answer(
  draft: Draft,
  opened: OpenBooking,
  dates: readonly BookedEvent[],
  { answer: said, comment: typed, proposedTime, timeZone }: Answered
): Promise<void> {
  const { engine } = draft
  const comment = typed ?? null
  const { now } = engine
  const { booking } = opened
  if (!booking.isInvited && said !== "yes") {
    refuseInput("Someone who booked is coming. Cancel the booking or move it instead.", ["answer"])
  }
  if (!booking.isInvited && proposedTime) {
    refuseInput("Only someone who was invited can propose another time.", ["proposedTime"])
  }
  if (dates.length > 1 && proposedTime) {
    refuseInput("This is about several dates. Propose a time for one of them.", ["proposedTime"])
  }
  const isSameZone = timeZone === undefined || timeZone === booking.timeZone
  const changed = dates
    .map((loaded) => ({ loaded, proposed: readProposal(said, proposedTime, { now, event: loaded.event }) }))
    .filter(
      ({ loaded: { place, hosts }, proposed }) =>
        place.answer !== said ||
        place.comment !== comment ||
        place.answeredAt === null ||
        !isSameProposal(place, proposed) ||
        !isSameZone ||
        (!booking.isInvited && requestIn(hosts) !== null)
    )
  if (changed.length === 0) {
    return
  }
  await readNumbers(draft, [booking.userId].filter(isPresent))
  for (const { loaded, proposed } of changed) {
    const { event, place } = loaded
    if (!booking.isInvited) {
      clearRequest(draft, loaded)
    } else if (said !== "yes" && place.status === "confirmed") {
      stayOut(draft, loaded)
    } else if (said === "yes" && place.status === "invited") {
      if (!hasSeat(loaded)) {
        refuse({ code: "FULL", message: "This is full." })
      }
      comeIn(draft, loaded)
    }
    changePlace(draft, place, { answer: said, comment, answeredAt: now, ...toProposed(proposed) })
    logEvent(draft, event, "answered", { bookingId: booking.id })
  }
  if (!isSameZone) {
    changeBooking(draft, booking, { timeZone })
  }
  send(draft, "attendee.answered", {
    ...aboutBooking(
      engine,
      opened,
      opened.directory,
      changed.map(({ loaded }) => ({ loaded, before: {} }))
    ),
    answer: said,
    comment,
    proposedTime: proposedIn(changed[0]?.proposed ?? null)
  })
}

/**
 * Saves what someone in a class as a whole says about one of its dates. Whatever it is, they keep their place in the
 * class, and with a `no` that date leaves them free.
 */
async function answerOneDate(
  draft: Draft,
  opened: OpenBooking,
  { series }: LoadedSeries,
  loaded: BookedEvent,
  { answer: said, comment: typed, proposedTime, timeZone }: Answered
): Promise<void> {
  const { engine } = draft
  const { now } = engine
  const { booking, directory } = opened
  const { event, place } = loaded
  if (booking.status !== "confirmed") {
    throw new SchedulingError(
      "CONFLICT",
      booking.status === "invited"
        ? "This class is booked as a whole. Answer for all of it with `answerInvitation`."
        : "A host still has to let them in, so there's nothing to answer yet."
    )
  }
  if (!booking.isInvited && proposedTime) {
    refuseInput("Only someone who was invited can propose another time.", ["proposedTime"])
  }
  const comment = typed ?? null
  const proposed = readProposal(said, proposedTime, { now, event })
  const isSameZone = timeZone === undefined || timeZone === booking.timeZone
  // A yes is about the time the class has now, so it's one for every date that moved with it.
  const others = opened.events.filter(
    (one) => one !== loaded && said === "yes" && one.place.answeredAt === null && !isMovedAlone(one.event)
  )
  const isSame = place.answer === said && place.comment === comment && place.answeredAt !== null
  if (isSame && isSameProposal(place, proposed) && isSameZone && others.length === 0) {
    return
  }
  const isBusy = said !== "no"
  if (isBusy && place.busyFrom === null) {
    await readNumbers(draft, [booking.userId].filter(isPresent))
    takeOwnNumber(draft, place)
  }
  changePlace(draft, place, {
    answer: said,
    comment,
    answeredAt: now,
    ...toProposed(proposed),
    busyFrom: isBusy ? event.startTime : null,
    busyTo: isBusy ? event.endTime : null
  })
  for (const one of others.filter((date) => isAhead(date, now))) {
    changePlace(draft, one.place, { answeredAt: now })
  }
  logSeries(draft, series, "answered", { bookingId: booking.id })
  if (!isSameZone) {
    changeBooking(draft, booking, { timeZone })
  }
  send(draft, "attendee.answered", {
    ...aboutBooking(engine, opened, directory, [{ loaded, before: {} }]),
    answer: said,
    comment,
    proposedTime: proposedIn(proposed)
  })
}

/** Saves what someone who was invited to a class as a whole says for all of it. */
async function answerWhole(
  draft: Draft,
  opened: OpenBooking,
  loaded: LoadedSeries,
  { answer: said, comment: typed, proposedTime, timeZone }: Answered
): Promise<void> {
  const { engine } = draft
  const { now } = engine
  const { booking, events, directory } = opened
  if (!isPartOfIt(booking) || loaded.series.status === "cancelled") {
    throw new SchedulingError("CONFLICT", "This was cancelled, so there's nothing to answer.")
  }
  const ahead = events.filter((date) => isAhead(date, now))
  const refusal = whyNotIn(loaded, ahead, now, { isByStaff: true })
  if (refusal && (refusal.code !== "FULL" || (said === "yes" && booking.status === "invited"))) {
    refuse(refusal)
  }
  if (proposedTime) {
    refuseInput("This is about all of a class, so there's no time to propose.", ["proposedTime"])
  }
  const comment = typed ?? null
  const isSameZone = timeZone === undefined || timeZone === booking.timeZone
  const isSame = ({ place }: BookedEvent) =>
    place.answer === said && place.comment === comment && place.answeredAt !== null
  if (ahead.every(isSame) && isSameZone) {
    return
  }
  const about = await answerForClass(draft, opened, { answer: said, comment })
  if (!isSameZone) {
    changeBooking(draft, booking, { timeZone })
  }
  const dates = about.map((date) => ({ loaded: date.loaded, before: {} }))
  send(draft, "attendee.answered", {
    ...aboutBooking(engine, opened, directory, dates),
    answer: said,
    comment,
    proposedTime: null
  })
}

function requireBooker(engine: Engine, { isBooker }: Standing): void {
  if (!isBooker && !engine.trusted) {
    requireActor(engine)
    forbid("Only whoever this booking is for can answer.")
  }
}

export async function answerBookingEvent(
  config: Config,
  context: Context,
  asked: Parsed<"answerBookingEvent">
): Promise<ShownBooking> {
  const engine = engineOf(config, context)
  const { shown } = await changeOpened(engine, "answerBookingEvent", asked, config.inputs.answerBookingEvent, {
    allow: (opened, { eventId }) => requireBooker(engine, dateIn(opened, eventId).standing),
    by: byForDate(engine),
    work: async (draft, opened, input) => {
      const { loaded } = dateIn(opened, input.eventId)
      requireOpen(loaded, engine.now)
      const inClass = classOf(opened)
      await (inClass ? answerOneDate(draft, opened, inClass, loaded, input) : answer(draft, opened, [loaded], input))
    }
  })
  return shown
}

export async function answerInvitation(
  config: Config,
  context: Context,
  asked: Parsed<"answerInvitation">
): Promise<ShownBooking> {
  const engine = engineOf(config, context)
  const { shown } = await changeOpened(engine, "answerInvitation", asked, config.inputs.answerInvitation, {
    allow: ({ standings }) => standings.forEach((standing) => requireBooker(engine, standing)),
    by: ({ booking, standings }) => whoActs(engine, booking, standings[0]!),
    work: async (draft, opened, input) => {
      if (!opened.booking.isInvited) {
        throw new SchedulingError("CONFLICT", "This was booked, and isn't an invitation.")
      }
      const inClass = classOf(opened)
      if (inClass) {
        await answerWhole(draft, opened, inClass, input)
        return
      }
      const dates = opened.events.filter((loaded) => isAhead(loaded, engine.now))
      if (dates.length === 0) {
        opened.events.slice(0, 1).forEach((loaded) => requireOpen(loaded, engine.now))
      }
      await answer(draft, opened, dates, input)
    }
  })
  return shown
}
