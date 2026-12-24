// What someone says to an invitation, or to a host who asks for another time.
import { whoActs, type OpenBooking, type ShownBooking, type Standing } from "./access.js"
import { byForDate, changeOpened, dateIn } from "./bookingChange.js"
import { changeBooking, changePlace, logEvent, send, type Draft } from "./change.js"
import type { Config } from "./config.js"
import { engineOf, isPresent, requireActor, type Context, type Engine } from "./engine.js"
import { forbid, refuseInput, SchedulingError } from "./errors.js"
import type { Parsed } from "./inputs.js"
import { isPartOfIt, requestIn, type BookedEvent } from "./load.js"
import { aboutBooking } from "./messages.js"
import { hasStarted, refuse } from "./notice.js"
import { readNumbers } from "./numbers.js"
import { clearRequest, comeIn, stayOut } from "./places.js"
import { isSameProposal, proposedIn, readProposal, toProposed } from "./proposal.js"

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
      await answer(draft, opened, [loaded], input)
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
      const dates = opened.events.filter((loaded) => isAhead(loaded, engine.now))
      if (dates.length === 0) {
        opened.events.slice(0, 1).forEach((loaded) => requireOpen(loaded, engine.now))
      }
      await answer(draft, opened, dates, input)
    }
  })
  return shown
}
