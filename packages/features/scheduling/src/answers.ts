// What someone says to an invitation, or to a host who asks for another time.
import { whoActs, type OpenBooking, type ShownBooking, type Standing } from "./access.js"
import { stepOf } from "./answerStep.js"
import { byForDate, changeOpened, dateIn } from "./bookingChange.js"
import { changeBooking, changePlace, logEvent, logSeries, send, type Draft } from "./change.js"
import type { Config } from "./config.js"
import { endPlaces } from "./endPlaces.js"
import { engineOf, isPresent, requireActor, type Context, type Engine } from "./engine.js"
import { forbid, refuseInput, SchedulingError } from "./errors.js"
import type { Parsed } from "./inputs.js"
import { wholeSeriesOf, isMovedAlone, isPartOfIt, requestIn, type BookedEvent, type LoadedSeries } from "./load.js"
import { aboutBooking } from "./messages.js"
import { hasStarted, refuse, whyNotCome } from "./notice.js"
import { readNumbers } from "./numbers.js"
import { clearRequest, comeIn, setPlace, stayOut, takeOwnNumber } from "./places.js"
import { isSameProposal, proposedIn, readProposal, toProposed } from "./proposal.js"
import type { AttendeeRow, BookingRow } from "./schema.js"
import { giveMember, givePlaces } from "./waitlist.js"
import { answerForSeries, endMember, whyNotIn } from "./wholeSeries.js"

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

/** Whether a place is held for someone who booked, so there's only a yes or a no to it. */
const isHeldFor = ({ isInvited }: BookingRow, { status }: Pick<AttendeeRow | BookingRow, "status">) =>
  !isInvited && status === "offered"

/** Whether someone has a place on a date, or a host still has to agree to it. */
const hasPlace = ({ event, place }: BookedEvent) =>
  event.status === "scheduled" && (place.status === "confirmed" || place.status === "pending")

/**
 * Whether someone who had a place held for them on a date gave this answer to that already. Nothing is held once they
 * did, so a call asks this before it refuses the same answer sent again.
 */
function hasSaid({ by }: Draft, booking: BookingRow, loaded: BookedEvent, asked: Answered): boolean {
  const { place } = loaded
  const { answer: said, comment = null, proposedTime, timeZone = booking.timeZone } = asked
  if (booking.isInvited || place.waitNumber === null || proposedTime) {
    return false
  }
  if (said === "no") {
    const isTheirs = place.endedBy === by.changedBy && place.endedById === by.userId
    return place.status === "cancelled" && isTheirs && place.reason === comment
  }
  const isSame = place.answer === said && place.comment === comment && timeZone === booking.timeZone
  return hasPlace(loaded) && isSame && place.answeredAt !== null
}

/**
 * The same for all of a booking. Each place they took has to say so, or a no would look as if it gave up those too. Nor
 * is a yes from before a host moved some dates about their new times.
 */
function hasSaidToAll(draft: Draft, { booking, events }: OpenBooking, asked: Answered): boolean {
  const isSaid = (loaded: BookedEvent) => hasSaid(draft, booking, loaded, asked)
  const has = events.filter(hasPlace)
  const taken = has.filter(({ place }) => place.waitNumber !== null)
  return events.some(isSaid) && taken.every(isSaid) && has.every(({ place }) => place.answeredAt !== null)
}

/** Refuses anything but a yes or a no from someone who has a place held for them. */
function requireYesOrNo({ answer: said, proposedTime }: Answered): void {
  if (said === "maybe") {
    refuseInput("This place is held for them. Answer `yes` to take it, or `no` to give it up.", ["answer"])
  }
  if (proposedTime) {
    refuseInput("Only someone who was invited can propose another time.", ["proposedTime"])
  }
}

/** Takes the places that are held for someone who was waiting, or gives them to whoever is next. */
async function answerOffer(
  draft: Draft,
  opened: OpenBooking,
  dates: readonly BookedEvent[],
  asked: Answered
): Promise<void> {
  const { booking, directory } = opened
  const comment = asked.comment ?? null
  if (asked.answer === "no") {
    await endPlaces(draft, [{ ...opened, dates }], { status: "cancelled", reason: comment })
    return
  }
  await readNumbers(draft, [booking.userId].filter(isPresent))
  if (asked.timeZone !== undefined && asked.timeZone !== booking.timeZone) {
    changeBooking(draft, booking, { timeZone: asked.timeZone })
  }
  const said = { answer: "yes", comment, answeredAt: draft.engine.now } as const
  givePlaces(draft, opened, directory, dates, { said })
}

/** Saves an answer for some dates of a booking, with one message about the ones it changes. */
async function answer(draft: Draft, opened: OpenBooking, all: readonly BookedEvent[], asked: Answered): Promise<void> {
  const { engine } = draft
  const { answer: said, proposedTime, timeZone } = asked
  const comment = asked.comment ?? null
  const { now } = engine
  const { booking } = opened
  if (all.some(({ place }) => isHeldFor(booking, place))) {
    requireYesOrNo(asked)
  }
  const isAboutOffer = ({ place }: BookedEvent) => ["take", "giveUp"].includes(stepOf(booking, place, said))
  const held = all.filter(isAboutOffer)
  const dates = all.filter((loaded) => !held.includes(loaded))
  if (held.length > 0) {
    held.forEach(({ event }) => readProposal(said, proposedTime, { now, event }))
    await answerOffer(draft, opened, held, asked)
  }
  if (dates.length === 0) {
    return
  }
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
    const step = stepOf(booking, place, said)
    if (!booking.isInvited) {
      clearRequest(draft, loaded)
    } else if (step === "stayOut") {
      stayOut(draft, loaded)
    } else if (step === "comeIn") {
      // Nobody gets past the people who are waiting.
      const refusal = whyNotCome(loaded, now, { isByStaff: true })
      if (refusal) {
        refuse(refusal)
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
 * Saves what someone in a series as a whole says about one of its dates. Whatever it is, they keep their place in the
 * series, and with a `no` that date leaves them free.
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
    const forAll = "This series is booked as a whole. Answer for all of it with `answerInvitation`."
    const messages: Partial<Record<BookingRow["status"] & string, string>> = {
      pending: "A host still has to let them in, so there's nothing to answer yet.",
      waitlisted: "They're still waiting for a place, so there's nothing to answer yet."
    }
    throw new SchedulingError("CONFLICT", messages[booking.status ?? "invited"] ?? forAll)
  }
  if (!booking.isInvited && proposedTime) {
    refuseInput("Only someone who was invited can propose another time.", ["proposedTime"])
  }
  const comment = typed ?? null
  const proposed = readProposal(said, proposedTime, { now, event })
  const isSameZone = timeZone === undefined || timeZone === booking.timeZone
  // A yes is about the time the series has now, so it's one for every date that moved with it.
  const others = opened.events.filter(
    (one) => one !== loaded && said === "yes" && one.place.answeredAt === null && !isMovedAlone(one.event)
  )
  const isSame = place.answer === said && place.comment === comment && place.answeredAt !== null
  if (isSame && isSameProposal(place, proposed) && isSameZone && others.length === 0) {
    return
  }
  if (said !== "no" && place.busyFrom === null) {
    await readNumbers(draft, [booking.userId].filter(isPresent))
    takeOwnNumber(draft, place)
  }
  setPlace(draft, loaded, place, { answer: said, comment, answeredAt: now, ...toProposed(proposed) })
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

/** Saves what someone who was invited to a series as a whole says for all of it. */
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
  const step = stepOf(booking, booking, said)
  const refusal = whyNotIn(loaded, ahead, now, { isByStaff: true })
  if (refusal && (refusal.code !== "FULL" || step === "comeIn")) {
    refuse(refusal)
  }
  const comment = typed ?? null
  if (isHeldFor(booking, booking)) {
    requireYesOrNo({ answer: said, proposedTime })
  }
  if (step === "giveUp") {
    endMember(draft, opened, { status: "cancelled", reason: comment })
    return
  }
  if (proposedTime) {
    refuseInput("This is about all of a series, so there's no time to propose.", ["proposedTime"])
  }
  if (step === "take") {
    await readNumbers(draft, [booking.userId].filter(isPresent))
    if (timeZone !== undefined && timeZone !== booking.timeZone) {
      changeBooking(draft, booking, { timeZone })
    }
    giveMember(draft, loaded, opened, directory, { said: { answer: "yes", comment, answeredAt: now } })
    return
  }
  const isSameZone = timeZone === undefined || timeZone === booking.timeZone
  const isSame = ({ place }: BookedEvent) =>
    place.answer === said && place.comment === comment && place.answeredAt !== null
  if (ahead.every(isSame) && isSameZone) {
    return
  }
  const about = await answerForSeries(draft, opened, { answer: said, comment })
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
      if (!isPartOfIt(loaded.place) && hasSaid(draft, opened.booking, loaded, input)) {
        return
      }
      requireOpen(loaded, engine.now)
      const inSeries = wholeSeriesOf(opened)
      await (inSeries ? answerOneDate(draft, opened, inSeries, loaded, input) : answer(draft, opened, [loaded], input))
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
      const { booking, events } = opened
      const inSeries = wholeSeriesOf(opened)
      // In a series as a whole their booking says what they have, and not a date that started before they had it.
      const has = inSeries ? [booking] : events.map(({ place }) => place)
      const isOffered = has.some((one) => isHeldFor(booking, one))
      if (!booking.isInvited && !isOffered) {
        if (hasSaidToAll(draft, opened, input)) {
          return
        }
        const hadOne = has.some(({ endedBy }) => endedBy === "notConfirmed")
        refuse(
          hadOne
            ? { code: "CLOSED", message: "The place wasn't confirmed in time, so it went to someone else." }
            : { code: "CONFLICT", message: "This was booked, and isn't an invitation." }
        )
      }
      if (inSeries) {
        await answerWhole(draft, opened, inSeries, input)
        return
      }
      const dates = events
        .filter((loaded) => isAhead(loaded, engine.now))
        .filter(({ place }) => booking.isInvited || place.status === "offered")
      if (dates.length === 0) {
        opened.events.slice(0, 1).forEach((loaded) => requireOpen(loaded, engine.now))
      }
      await answer(draft, opened, dates, input)
    }
  })
  return shown
}
