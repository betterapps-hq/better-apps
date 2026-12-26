import { isStaff, standingsFor, type ShownBooking } from "./access.js"
import { changeOpened } from "./bookingChange.js"
import { byStaff, logBooking, logEvent, send } from "./change.js"
import type { Config } from "./config.js"
import { endPlaces } from "./endPlaces.js"
import { engineOf, requireActor, type Context } from "./engine.js"
import { forbid, SchedulingError } from "./errors.js"
import type { Parsed } from "./inputs.js"
import { aboutConfirmed, statusBefore } from "./messages.js"
import { refuse } from "./notice.js"
import { clearRequest } from "./places.js"
import { confirmPlace } from "./requests.js"
import { setTimer } from "./timers.js"
import { toPlaceStatus } from "./views.js"
import { endMember, letIn } from "./wholeSeries.js"

export async function answerRequest(
  config: Config,
  context: Context,
  asked: Parsed<"answerRequest">
): Promise<ShownBooking> {
  const engine = engineOf(config, context)
  const { shown } = await changeOpened(engine, "answerRequest", asked, config.inputs.answerRequest, {
    allow: (opened) => {
      if (!standingsFor(opened).some(isStaff)) {
        requireActor(engine)
        forbid("Only a host or manager can confirm or decline this.")
      }
    },
    by: () => byStaff(engine),
    work: async (draft, opened, { requestId, status, reason = null }) => {
      const { booking, standings, inSeries, directory } = opened
      if (inSeries && booking.requestId === requestId && booking.status === "pending") {
        if (status === "declined") {
          endMember(draft, opened, { status, reason })
        } else {
          letIn(draft, opened)
        }
        return
      }
      const asking = opened.events.filter(
        ({ place }, index) => place.requestId === requestId && isStaff(inSeries ?? standings[index]!)
      )
      if (asking.length === 0) {
        throw new SchedulingError(
          "CONFLICT",
          "This booking changed after you opened it. Look at it again, then answer."
        )
      }
      const dates = asking.filter(({ place }) => place.status === "pending")
      if (dates.length === 0 && asking.some(({ place }) => place.endedBy === "noAnswer")) {
        refuse({ code: "CLOSED", message: "Nobody answered in time, so this was declined." })
      }
      if (dates.length === 0 && asking.some((loaded) => toPlaceStatus(loaded).status !== status)) {
        throw new SchedulingError("CONFLICT", "This isn't waiting for an answer any more.")
      }
      if (dates.length === 0) {
        return
      }
      if (opened.events.length > 1) {
        logBooking(draft, opened.booking, "decided")
      }
      if (status === "declined") {
        await endPlaces(draft, [{ ...opened, dates }], { status, reason })
        return
      }
      const events = dates.map((loaded) => ({ loaded, before: statusBefore(loaded) }))
      for (const loaded of dates) {
        confirmPlace(draft, loaded)
        clearRequest(draft, loaded)
        logEvent(draft, loaded.event, "confirmed", { bookingId: loaded.booking.id })
        setTimer(draft, loaded)
      }
      send(draft, "booking.confirmed", aboutConfirmed(engine, opened, directory, events))
    }
  })
  return shown
}
