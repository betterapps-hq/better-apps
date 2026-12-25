import type { StandardSchemaV1 } from "better-apps"
import {
  isStaff,
  openBooking,
  showBooking,
  whoActs,
  type OpenBooking,
  type ShownBooking,
  type Standing
} from "./access.js"
import { isFree, readOverlaps, teamAt, withBreaks, type Host } from "./availability.js"
import { checkAdditionalFields, keptAdditionalFields } from "./book.js"
import { byStaff, changeBooking, changeEvent, changePlace, logEvent, makeChange, send, type Draft } from "./change.js"
import { changesIn } from "./changesIn.js"
import { withoutUndefined, type Config } from "./config.js"
import { engineOf, isPresent, requireActor, unique, type Context, type Engine } from "./engine.js"
import { forbid, refuseInput, SchedulingError } from "./errors.js"
import { bookableOf, eventIn, hostsOf, readHostDays } from "./getAvailability.js"
import { randomKey } from "./ids.js"
import type { Parsed } from "./inputs.js"
import { longestEvent } from "./limits.js"
import { requestIn, type BookedEvent } from "./load.js"
import { minute } from "./localTime.js"
import { aboutBooking, statusBefore } from "./messages.js"
import { isWaitingForTime, refuse, whyNotCancel, whyNotReschedule } from "./notice.js"
import { readNumbers } from "./numbers.js"
import { clearRequest, giveTurnsFor, hostIds, occupy, release } from "./places.js"
import type { Range } from "./ranges.js"
import type { Overlap } from "./records.js"
import { requireStaff, runHook } from "./rules.js"
import type { EventRow } from "./schema.js"
import { setTimer } from "./timers.js"
import { toBooking, toBookingEvent, toEndedBy } from "./views.js"

type AboutBooking = { bookingId: string; key?: string | undefined }

type Change<Input> = {
  /** Refuses someone who can't do this, before the app's hook runs, and again on what's there when it's saved. */
  allow: (opened: OpenBooking, input: Input) => void
  /** Who does it, for the log and the messages. */
  by: (opened: OpenBooking, input: Input) => Draft["by"]
  /** Checks what the app keeps with it by the app's own schema, before the hook gets it. */
  check?: (asked: Input) => Promise<Input>
  work: (draft: Draft, opened: OpenBooking, input: Input) => Promise<Overlap[] | void> | Overlap[] | void
}

type Changed = { shown: ShownBooking; overlaps: Overlap[]; opened: OpenBooking; previousKey: string }

/**
 * Opens a booking, checks who may change it, asks the app's hook, and then works the change out. When something else
 * changed one of its events meanwhile, it's opened again.
 */
async function changeOpened<Input extends AboutBooking>(
  engine: Engine,
  name: string,
  asked: Input,
  schema: StandardSchemaV1<unknown, Input>,
  { allow, by, check, work }: Change<Input>
): Promise<Changed> {
  const before = await openBooking(engine, asked)
  allow(before, asked)
  const input = await runHook(engine, name, check ? await check(asked) : asked, schema, {
    booking: toBooking(before),
    events: before.events.map((event) => toBookingEvent(event, before.directory, { now: engine.now }))
  })
  const previousKey = before.booking.key
  let first: OpenBooking | null = before
  return makeChange(
    engine,
    async (draft) => {
      const opened = first ?? (await openBooking(engine, asked))
      first = null
      allow(opened, input)
      const overlaps = (await work(draft, opened, input)) ?? []
      return { shown: showBooking(engine, opened), overlaps, opened, previousKey }
    },
    by(before, asked)
  )
}

/** One date of a booking, and what the caller is to it. */
function dateIn(opened: OpenBooking, eventId: string): { loaded: BookedEvent; standing: Standing } {
  const { loaded, index } = eventIn(opened, eventId)
  return { loaded, standing: opened.standings[index]! }
}

const byForDate =
  (engine: Engine) =>
  (opened: OpenBooking, { eventId }: { eventId: string }) =>
    whoActs(engine, opened.booking, dateIn(opened, eventId).standing)

function requireTheirs(engine: Engine, isTheirs: boolean): void {
  if (!isTheirs) {
    requireActor(engine)
    forbid("Only whoever booked this and its hosts can change it.")
  }
}

/** Whether every host is still there, and has nothing on. */
const areFree = (hosts: readonly Host[], time: Range) => hosts.every((host) => host.isMember && isFree(host, time))

const isTheirs = (standing: Standing) => standing.isBooker || isStaff(standing)

/** Keeps what a host changed on this event alone. A time that whoever booked picked themselves isn't. */
const withStartTime = (changedAlone: readonly string[], isByBooker: boolean) =>
  isByBooker ? changedAlone.filter((name) => name !== "startTime") : unique([...changedAlone, "startTime"])

export async function rescheduleBooking(
  config: Config,
  context: Context,
  asked: Parsed<"rescheduleBooking">
): Promise<ShownBooking & { overlaps: Overlap[] }> {
  const engine = engineOf(config, context)
  const { now } = engine
  const { shown, overlaps } = await changeOpened(engine, "rescheduleBooking", asked, config.inputs.rescheduleBooking, {
    allow: (opened, { eventId, allowConflicts }) => {
      const { standing } = dateIn(opened, eventId)
      requireTheirs(engine, isTheirs(standing))
      requireStaff(isStaff(standing) || !allowConflicts, "Only a host or manager can book over something else.")
    },
    by: byForDate(engine),
    work: async (draft, opened, { eventId, startTime, reason = null, allowConflicts = false }) => {
      const { loaded, standing } = dateIn(opened, eventId)
      const { event, hosts, place, booking } = loaded
      const start = startTime.getTime()
      const isStaffAsking = isStaff(standing)
      const request = requestIn(hosts)
      const isProposed = request?.proposedStartTime?.getTime() === start
      const usual = bookableOf(event)
      const end =
        isProposed && request.proposedEndTime
          ? request.proposedEndTime.getTime()
          : start + usual.durationMinutes * minute
      const bookable = { ...usual, durationMinutes: (end - start) / minute }
      // A host can propose another length at the same start.
      const isThere = start === event.startTime.getTime() && (!isProposed || end === event.endTime.getTime())
      if (event.status === "scheduled" && place.status === "confirmed" && isThere) {
        return []
      }
      const refusal = whyNotReschedule(loaded, { now, isStaff: isStaffAsking })
      if (refusal) {
        refuse(refusal)
      }
      if (start <= now.getTime()) {
        refuse({ code: "CLOSED", message: "That time has passed." })
      }
      await readNumbers(draft, [...hostIds(loaded), booking.userId].filter(isPresent))
      const current = await readHostDays(
        engine,
        { orgId: event.orgId, hosts: await hostsOf(engine, loaded) },
        { start, end },
        event
      )
      const team = { fixed: current, groups: [] }
      const asking = { now, isStaff: isStaffAsking }
      if (allowConflicts) {
        // Someone who only hosts it can go over their own calendar, and not over another host's.
        const isOver = ({ userId }: Host) => standing.isManager || userId === engine.actor?.userId
        if (!teamAt(bookable, team, start, asking).pick({ isOver })) {
          refuse({ code: "TAKEN", message: "Someone else who hosts this isn't free then. Pick another time." })
        }
      } else if (isProposed) {
        // A time that a host proposed can be outside their hours. It still has to be free.
        if (!areFree(current, withBreaks(start, end, event.settings))) {
          refuse({ code: "TAKEN", message: "The time the host proposed was just taken. Pick another one." })
        }
      } else {
        const whyNot = teamAt(bookable, team, start, asking).whyNotOpen()
        if (whyNot) {
          refuse(whyNot)
        }
      }
      const isByBooker = draft.by.changedBy === "attendee"
      const before = {
        previousEventId: event.id,
        previousStartTime: event.startTime,
        previousEndTime: event.endTime
      }
      const changed = [...(event.status === "cancelled" ? ["status"] : []), "startTime", "endTime"]
      changeEvent(draft, event, {
        status: "scheduled",
        startTime,
        endTime: new Date(end),
        reason,
        endedBy: null,
        endedById: null,
        changedAlone: withStartTime(event.changedAlone, isByBooker)
      })
      clearRequest(draft, loaded)
      occupy(draft, loaded, { isByBooker: true })
      if (changed.includes("status")) {
        await giveTurnsFor(draft, loaded, hostIds(loaded))
      }
      changePlace(draft, place, { reason })
      logEvent(draft, event, "rescheduled", { bookingId: booking.id })
      setTimer(draft, event)
      const about = aboutBooking(engine, opened, opened.directory, [{ loaded, before }])
      const { directory } = opened
      send(draft, "booking.updated", {
        ...aboutBooking(engine, opened, directory, [{ loaded, before: {} }]),
        changed,
        reason
      })
      send(draft, "booking.rescheduled", {
        ...about,
        reason,
        rescheduledBy: toEndedBy(directory, booking, draft.by.changedBy, draft.by.userId)
      })
      return allowConflicts ? readOverlaps(engine, event, { start, end }, current) : []
    }
  })
  return { ...shown, overlaps }
}

export async function requestReschedule(
  config: Config,
  context: Context,
  asked: Parsed<"requestReschedule">
): Promise<ShownBooking> {
  const engine = engineOf(config, context)
  const { now, actor } = engine
  const { shown } = await changeOpened(engine, "requestReschedule", asked, config.inputs.requestReschedule, {
    allow: (opened, { eventId }) => {
      if (!isStaff(dateIn(opened, eventId).standing)) {
        requireActor(engine)
        forbid("Only a host or manager can ask to move this. Whoever booked can move it themselves.")
      }
    },
    by: () => byStaff(engine),
    work: async (draft, opened, { eventId, answer, comment = null, proposedTime }) => {
      const { loaded } = dateIn(opened, eventId)
      const { event, hosts, place, booking } = loaded
      const proposed = readProposal(answer, proposedTime, { now, event })
      const waiting = requestIn(hosts)
      if (place.status === "cancelled" || (event.status === "cancelled" && !isWaitingForTime(loaded))) {
        throw new SchedulingError("CONFLICT", "This was cancelled, so there's nothing to move.")
      }
      if (event.status === "cancelled" && answer !== "no") {
        throw new SchedulingError("CONFLICT", "The old time is already free. Propose another one, or cancel it.")
      }
      if (event.status === "scheduled" && event.startTime <= now) {
        refuse({ code: "CLOSED", message: "This has already started, so it can't be moved." })
      }
      const isSameTime =
        waiting?.proposedStartTime?.getTime() === proposed?.start &&
        waiting?.proposedEndTime?.getTime() === proposed?.end
      if (answer === "yes" ? !waiting : waiting?.answer === answer && waiting.comment === comment && isSameTime) {
        return
      }
      if (proposed) {
        const current = await readHostDays(
          engine,
          { orgId: event.orgId, hosts: await hostsOf(engine, loaded) },
          proposed,
          event
        )
        if (!areFree(current, withBreaks(proposed.start, proposed.end, event.settings))) {
          refuse({ code: "TAKEN", message: "That time isn't free. Propose another one." })
        }
      }
      clearRequest(draft, loaded)
      const own = hosts.find(({ userId }) => userId === actor?.userId) ?? hosts[0]
      if (answer !== "yes" && own) {
        changePlace(draft, own, {
          answer,
          comment,
          proposedStartTime: proposed ? new Date(proposed.start) : null,
          proposedEndTime: proposed ? new Date(proposed.end) : null,
          answeredAt: now
        })
      }
      if (answer === "no" && event.status === "scheduled") {
        changeEvent(draft, event, {
          status: "cancelled",
          reason: null,
          endedBy: draft.by.changedBy,
          endedById: draft.by.userId
        })
        release(draft, [loaded])
      }
      changePlace(draft, place, {})
      logEvent(draft, event, "rescheduleRequested", { bookingId: booking.id })
      setTimer(draft, event)
      send(draft, "booking.rescheduleRequested", {
        ...aboutBooking(engine, opened, opened.directory, [{ loaded, before: {} }]),
        answer,
        comment,
        proposedTime: proposed && { startTime: new Date(proposed.start), endTime: new Date(proposed.end) }
      })
    }
  })
  return shown
}

/** The time a host proposes, as long as the old one unless they say. */
function readProposal(
  answer: "yes" | "no" | "maybe",
  time: { startTime: Date; endTime?: Date | undefined } | undefined,
  { now, event }: { now: Date; event: Pick<EventRow, "startTime" | "endTime" | "status"> }
): { start: number; end: number } | null {
  if (!time) {
    return null
  }
  const start = time.startTime.getTime()
  const end = time.endTime?.getTime() ?? start + event.endTime.getTime() - event.startTime.getTime()
  if (answer === "yes") {
    refuseInput("A `yes` keeps the time, so there's nothing to propose.", ["proposedTime"])
  }
  if (start <= now.getTime()) {
    refuseInput("Propose a time that's still ahead.", ["proposedTime", "startTime"])
  }
  if (end <= start || end - start > longestEvent * minute) {
    refuseInput("The time has to end after it starts, and 14 days later at most.", ["proposedTime", "endTime"])
  }
  if (event.status === "scheduled" && start === event.startTime.getTime() && end === event.endTime.getTime()) {
    refuseInput("That's the time it has already. Propose another one.", ["proposedTime"])
  }
  return { start, end }
}

export async function answerBookingEvent(
  config: Config,
  context: Context,
  asked: Parsed<"answerBookingEvent">
): Promise<ShownBooking> {
  const engine = engineOf(config, context)
  const { now } = engine
  const { shown } = await changeOpened(engine, "answerBookingEvent", asked, config.inputs.answerBookingEvent, {
    allow: (opened, { eventId }) => {
      if (!dateIn(opened, eventId).standing.isBooker && !engine.trusted) {
        requireActor(engine)
        forbid("Only whoever booked this can answer.")
      }
    },
    by: byForDate(engine),
    work: (draft, opened, { eventId, answer, comment = null, timeZone }) => {
      const { loaded } = dateIn(opened, eventId)
      const { event, hosts, place, booking } = loaded
      if (event.status === "cancelled" || place.status === "cancelled") {
        throw new SchedulingError("CONFLICT", "That time is already free. Pick another one.")
      }
      if (event.startTime <= now) {
        refuse({ code: "CLOSED", message: "This has already started." })
      }
      const isSameZone = timeZone === undefined || timeZone === booking.timeZone
      if (place.answer === answer && place.comment === comment && isSameZone && !requestIn(hosts)) {
        return
      }
      clearRequest(draft, loaded)
      changePlace(draft, place, { answer, comment, answeredAt: now })
      if (!isSameZone) {
        changeBooking(draft, booking, { timeZone })
      }
      logEvent(draft, event, "answered", { bookingId: booking.id })
      send(draft, "attendee.answered", {
        ...aboutBooking(engine, opened, opened.directory, [{ loaded, before: {} }]),
        answer,
        comment,
        proposedTime: null
      })
    }
  })
  return shown
}

/** Gives up a booking's place on some dates. A call that nobody else booked is cancelled with it. */
export async function giveUp(
  draft: Draft,
  opened: Pick<OpenBooking, "booking" | "events" | "directory">,
  dates: readonly BookedEvent[],
  reason: string | null
): Promise<void> {
  const { by } = draft
  const { directory, booking } = opened
  const events = dates.map((loaded) => ({ loaded, before: statusBefore(loaded) }))
  const ending = { reason, endedBy: by.changedBy, endedById: by.userId }
  for (const loaded of dates) {
    const { event, place } = loaded
    if (event.status === "scheduled") {
      changeEvent(draft, event, { status: "cancelled", ...ending })
    }
    clearRequest(draft, loaded)
    changePlace(draft, place, { status: "cancelled", ...ending })
    logEvent(draft, event, "cancelled", { bookingId: booking.id })
    setTimer(draft, event)
  }
  release(draft, dates)
  send(draft, "booking.cancelled", {
    ...aboutBooking(draft.engine, opened, directory, events),
    reason,
    endedBy: toEndedBy(directory, booking, by.changedBy, by.userId)
  })
}

export async function cancelBooking(
  config: Config,
  context: Context,
  asked: Parsed<"cancelBooking">
): Promise<ShownBooking> {
  const engine = engineOf(config, context)
  const { now } = engine
  const { shown } = await changeOpened(engine, "cancelBooking", asked, config.inputs.cancelBooking, {
    allow: ({ standings }) => requireTheirs(engine, standings.some(isTheirs)),
    by: ({ booking, standings }) => whoActs(engine, booking, standings.find(isTheirs)!),
    work: async (draft, opened, { reason = null }) => {
      const dates = opened.events
        .map((loaded, index) => ({ loaded, standing: opened.standings[index]! }))
        .filter(({ loaded, standing }) => loaded.place.status === "confirmed" && isTheirs(standing))
        .map(({ loaded, standing }) => ({ loaded, refusal: whyNotCancel(loaded, { now, isStaff: isStaff(standing) }) }))
      const open = dates.filter(({ refusal }) => refusal === null)
      const refusal = dates[0]?.refusal
      if (open.length === 0 && refusal) {
        refuse(refusal)
      }
      if (open.length > 0) {
        await giveUp(
          draft,
          opened,
          open.map(({ loaded }) => loaded),
          reason
        )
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
      if (loaded.place.status === "cancelled") {
        return
      }
      const refusal = whyNotCancel(loaded, { now, isStaff: isStaff(standing) })
      if (refusal) {
        refuse(refusal)
      }
      await giveUp(draft, opened, [loaded], reason)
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
      allow: ({ standings }) => requireTheirs(engine, standings.length > 0 && standings.every(isTheirs)),
      by: ({ booking, standings }) => whoActs(engine, booking, standings[0]!),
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
