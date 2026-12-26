// Giving up a booking, and correcting what it says about someone.
import { isStaff, standingsFor, whoActs, type OpenBooking, type ShownBooking } from "./access.js"
import { checkAdditionalFields, keptAdditionalFields } from "./additionalFields.js"
import { byForDate, changeOpened, dateIn, isTheirs, requireTheirs } from "./bookingChange.js"
import { changeBooking, changePlace, send, type Draft } from "./change.js"
import { changesIn } from "./changesIn.js"
import { withoutUndefined, type Config } from "./config.js"
import { endPlaces } from "./endPlaces.js"
import { engineOf, type Context } from "./engine.js"
import { SchedulingError } from "./errors.js"
import { randomKey } from "./ids.js"
import type { Parsed } from "./inputs.js"
import { wholeSeriesOf, isPartOfIt, isWhole, type LoadedSeries } from "./load.js"
import { aboutBooking } from "./messages.js"
import { isStillOpen, refuse, whyNotCancel, whyNotLeave } from "./notice.js"
import { endMember } from "./wholeSeries.js"

/** Gives up a place in a series as a whole: every date that's left, and those a host had cancelled. */
function leaveSeries(
  draft: Draft,
  opened: OpenBooking,
  { series }: LoadedSeries,
  { fromEventId, reason }: { fromEventId: string | undefined; reason: string | null }
): void {
  const { booking, events, inSeries } = opened
  if (fromEventId !== undefined) {
    throw new SchedulingError("CONFLICT", "This series is booked as a whole, so nobody can give up a part of it.")
  }
  if (!isPartOfIt(booking)) {
    return
  }
  const asking = { now: draft.engine.now, isStaff: inSeries !== null && isStaff(inSeries) }
  const refusal = whyNotLeave({ booking, series, events }, asking)
  if (refusal) {
    refuse(refusal)
  }
  endMember(draft, opened, { status: "cancelled", reason })
}

export async function cancelBooking(
  config: Config,
  context: Context,
  asked: Parsed<"cancelBooking">
): Promise<ShownBooking> {
  const engine = engineOf(config, context)
  const { now } = engine
  const { shown } = await changeOpened(engine, "cancelBooking", asked, config.inputs.cancelBooking, {
    allow: (opened) => requireTheirs(engine, standingsFor(opened).some(isTheirs)),
    by: (opened) => whoActs(engine, opened.booking, standingsFor(opened).find(isTheirs)!),
    work: async (draft, opened, { fromEventId, reason = null }) => {
      const loaded = wholeSeriesOf(opened)
      if (loaded) {
        leaveSeries(draft, opened, loaded, { fromEventId, reason })
        return
      }
      const from = fromEventId === undefined ? null : dateIn(opened, fromEventId).loaded.event.startTime
      const dates = opened.events
        .map((loaded, index) => ({ loaded, standing: opened.standings[index]! }))
        .filter(({ loaded, standing }) => isStillOpen(loaded) && isTheirs(standing))
        .filter(({ loaded }) => from === null || loaded.event.startTime >= from)
        .map(({ loaded, standing }) => ({ loaded, refusal: whyNotCancel(loaded, { now, isStaff: isStaff(standing) }) }))
      const open = dates.filter(({ refusal }) => refusal === null)
      const refusal = dates[0]?.refusal
      if (open.length === 0 && refusal) {
        refuse(refusal)
      }
      if (open.length > 0) {
        const ending = { ...opened, dates: open.map(({ loaded }) => loaded) }
        await endPlaces(draft, [ending], { status: "cancelled", reason })
      }
    }
  })
  return shown
}

export async function cancelBookingEvent(
  config: Config,
  context: Context,
  asked: Parsed<"cancelBookingEvent">
): Promise<ShownBooking> {
  const engine = engineOf(config, context)
  const { now } = engine
  const { shown } = await changeOpened(engine, "cancelBookingEvent", asked, config.inputs.cancelBookingEvent, {
    allow: (opened, { eventId }) => requireTheirs(engine, isTheirs(dateIn(opened, eventId).standing)),
    by: byForDate(engine),
    work: async (draft, opened, { eventId, reason = null }) => {
      const { loaded, standing } = dateIn(opened, eventId)
      if (isWhole(opened.booking)) {
        throw new SchedulingError(
          "CONFLICT",
          "This series is booked as a whole. Say no to one date with `answerBookingEvent`, or cancel the booking."
        )
      }
      if (!isStillOpen(loaded)) {
        return
      }
      const refusal = whyNotCancel(loaded, { now, isStaff: isStaff(standing) })
      if (refusal) {
        refuse(refusal)
      }
      await endPlaces(draft, [{ ...opened, dates: [loaded] }], { status: "cancelled", reason })
    }
  })
  return shown
}

export async function updateBooking(
  config: Config,
  context: Context,
  asked: Parsed<"updateBooking">
): Promise<ShownBooking & { key?: string }> {
  const engine = engineOf(config, context)
  const { shown, opened, previousKey } = await changeOpened(
    engine,
    "updateBooking",
    asked,
    config.inputs.updateBooking,
    {
      // It changes who's coming on every date, so it takes the right to each of them.
      allow: (opened) => {
        const standings = standingsFor(opened)
        requireTheirs(engine, standings.length > 0 && standings.every(isTheirs))
      },
      by: (opened) => whoActs(engine, opened.booking, standingsFor(opened)[0]!),
      check: async (input) => (input.additionalFields === undefined ? input : checkAdditionalFields(config, input)),
      work: (draft, current, { bookingId: _, key: _key, additionalFields, ...fields }) => {
        const { booking, events, directory } = current
        const update = withoutUndefined({
          ...fields,
          ...(additionalFields === undefined
            ? {}
            : { additionalFields: keptAdditionalFields(config, additionalFields) })
        })
        const changed = changesIn(booking, update)
        if (changed.length === 0) {
          return
        }
        // A link that went to a wrong address stops working.
        changeBooking(draft, booking, { ...update, ...(changed.includes("email") ? { key: randomKey() } : {}) })
        for (const { place } of events) {
          // Only when it's what changes, or an older address could come back over one that was just typed.
          const isTheirs = changed.includes("email") && place.userId === null
          changePlace(draft, place, isTheirs ? { email: booking.email } : {})
        }
        send(draft, "booking.updated", {
          ...aboutBooking(
            engine,
            current,
            directory,
            events.map((loaded) => ({ loaded, before: {} }))
          ),
          changed,
          reason: null
        })
      }
    }
  )
  const { key } = opened.booking
  return opened.hasKey && key !== previousKey ? { ...shown, key } : shown
}
