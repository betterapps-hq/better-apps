// Moving a booking, and a host who asks for another time.
import { isStaff, type ShownBooking } from "./access.js"
import { accountOf, placesOfOne, readSamePeople } from "./alreadyIn.js"
import { anywhere, isFree, readOverlaps, readPlacesOf, teamAt, withBreaks, type Host } from "./availability.js"
import { byForDate, changeOpened, dateIn, isTheirs, requireTheirs } from "./bookingChange.js"
import { byStaff, changeEvent, changePlace, logEvent, placeEvent, send, type Draft } from "./change.js"
import type { Config } from "./config.js"
import { engineOf, findIn, isPresent, requireActor, unique, type Context, type Engine } from "./engine.js"
import { forbid, refuseInput, SchedulingError } from "./errors.js"
import { bookableOf, hostsOf, minutesIn, readHostDays } from "./getAvailability.js"
import type { Parsed } from "./inputs.js"
import { sayYes } from "./joinEvent.js"
import {
  as,
  isIn,
  isMadeByHost,
  isWhole,
  loadPeople,
  requestIn,
  type BookedEvent,
  type LoadedEvent,
  type Placed
} from "./load.js"
import { minute } from "./localTime.js"
import { aboutBooking, statusBefore } from "./messages.js"
import { moveToDate } from "./moveDate.js"
import { addEvent } from "./newEvent.js"
import { isStillOpen, isWaitingForTime, refuse, whyNotReschedule } from "./notice.js"
import { readNumbers } from "./numbers.js"
import {
  bringEveryone,
  clearRequest,
  freeEveryone,
  freeHosts,
  giveTurnsFor,
  holdHosts,
  holdOf,
  holdWithout,
  hostIds,
  movePlaces,
  occupyHosts,
  placeAt,
  setPlace
} from "./places.js"
import { isSameProposal, proposedIn, readProposal, toProposed } from "./proposal.js"
import type { Range } from "./ranges.js"
import type { Overlap } from "./records.js"
import { askHosts, confirmPlace, othersIn } from "./requests.js"
import { requireStaff } from "./rules.js"
import { attendeeModel, eventModel, logModel, type EventRow, type LogRow } from "./schema.js"
import {
  findShared,
  isInWindow,
  loadShared,
  readAlreadyThere,
  roomIn,
  seatsToMove,
  type AlreadyThere
} from "./seats.js"
import { overlapsOfResources, refuseTaken } from "./settleResources.js"
import { tellMoved } from "./tellMoved.js"
import { setTimer } from "./timers.js"

/** Whether every host is still there, and has nothing on. */
const areFree = (hosts: readonly Host[], time: Range) => hosts.every((host) => host.isMember && isFree(host, time))

/** Keeps what a host changed on this event alone. A time that whoever booked picked themselves isn't. */
const withStartTime = (changedAlone: readonly string[], isByBooker: boolean) =>
  isByBooker ? changedAlone.filter((name) => name !== "startTime") : unique([...changedAlone, "startTime"])

type Asking = { now: Date; isStaff: boolean; allowConflicts: boolean }

type Joining = {
  joined: LoadedEvent
  isThere: AlreadyThere["isThere"]
  /** The invitations there of people who come along and have a place now. Moving is a yes to them. */
  invitations: ReadonlyMap<Placed, Placed>
}

/** Finds the invitations to an event that some people have. */
async function readInvitationsOf(
  engine: Engine,
  joined: LoadedEvent,
  people: readonly Placed[]
): Promise<Map<Placed, Placed>> {
  const invited = people.length === 0 ? [] : await loadPeople(engine, joined, ["invited"])
  const isSame = await readSamePeople(
    engine,
    [...people, ...invited].map(({ booking }) => booking)
  )
  return new Map(
    people.flatMap((one) => {
      const invitation = invited.find(({ booking }) => isSame(booking, one.booking))
      return invitation ? [[one, invitation] as const] : []
    })
  )
}

/**
 * The event that a booking can join at another time: one of the same event type, with the same hosts. `null` when they
 * have none then.
 */
async function findToJoin(
  engine: Engine,
  loaded: BookedEvent,
  start: number,
  moving: { seats: number; people: readonly Placed[]; asking: Asking }
): Promise<Joining | null> {
  const { seats, people, asking } = moving
  const { event, booking } = loaded
  if (event.settings.capacity === null || event.eventTypeId === null) {
    return null
  }
  const wanted = { hostIds: hostIds(loaded) }
  const shared = await findShared(engine, [event.eventTypeId], { start, end: start + 1 }, wanted)
  const found = shared.filter((one) => one.event.id !== event.id)
  if (found.length === 0) {
    return null
  }
  const open = found.filter((one) => isInWindow(one, asking))
  if (open.length === 0) {
    refuse({ code: "CLOSED", message: "That time can't be booked now." })
  }
  const thereIn = await readAlreadyThere(
    engine,
    open.map((one) => one.event.id),
    people
  )
  const roomy = open.find(
    (one) => (asking.allowConflicts ? one.room : one.seats) + thereIn(one.event.id).count >= seats
  )
  if (!roomy) {
    return refuse({ code: "FULL", message: "That time is full. Pick another one." })
  }
  const joined = await loadShared(engine, roomy, wanted, placesOfOne(engine, await accountOf(engine, booking)))
  if (!joined) {
    // It's another host's by now, or at another time, so whoever moves looks again.
    return findToJoin(engine, loaded, start, moving)
  }
  if (joined.place) {
    throw new SchedulingError("CONFLICT", "They already have a place at that time.")
  }
  const { isThere, isOnlyInvited, count } = (await readAlreadyThere(engine, [roomy.event.id], people))(roomy.event.id)
  // It filled up since it was found.
  if (roomIn(joined, asking.allowConflicts === true) + count < seats) {
    return refuse({ code: "FULL", message: "That time is full. Pick another one." })
  }
  return { joined, isThere, invitations: await readInvitationsOf(engine, joined, people.filter(isOnlyInvited)) }
}

type Move = {
  start: number
  end: number
  reason: string | null
  isByBooker: boolean
  /** An event to join, or `null` to have one at the new time. */
  toJoin: LoadedEvent | null
  /** How long the others in the old event keep it. `null` when there are none, and then it goes along. */
  hold: Awaited<ReturnType<typeof holdWithout>>
  /** The people who were asked along, when they go along too. */
  people: readonly Placed[]
  /** Whether one of them is already in the event to join. */
  isThere: AlreadyThere["isThere"]
  /** The invitations that some of them have there. */
  invitations: Joining["invitations"]
}

/** Moves the event itself, when nobody else booked it. */
async function moveEvent(draft: Draft, loaded: BookedEvent, move: Move): Promise<BookedEvent> {
  const { event } = loaded
  const wasCancelled = event.status === "cancelled"
  placeEvent(draft, loaded, {
    status: "scheduled",
    startTime: new Date(move.start),
    endTime: new Date(move.end),
    reason: move.reason,
    endedBy: null,
    endedById: null,
    changedAlone: withStartTime(event.changedAlone, move.isByBooker)
  })
  clearRequest(draft, loaded)
  occupyHosts(draft, loaded)
  if (wasCancelled) {
    await giveTurnsFor(draft, [loaded], hostIds(loaded))
  }
  return loaded
}

/** Moves a booking out of an event, to one that's there or to a new one like it. */
async function moveOut(draft: Draft, loaded: BookedEvent, move: Move): Promise<BookedEvent> {
  const { event, booking } = loaded
  const { reason, toJoin, hold, people, isThere, invitations } = move
  const { eventTypeId, orgId, title, description, timeZone, settings, metadata } = event
  let there = toJoin
  if (!there) {
    const time = { startTime: new Date(move.start), endTime: new Date(move.end) }
    const changedAlone = withStartTime(event.changedAlone, move.isByBooker)
    const copy = { eventTypeId, orgId, title, description, timeZone, settings, metadata, changedAlone, ...time }
    there = addEvent(draft, copy, { hostIds: hostIds(loaded), resourceIds: loaded.resourceIds })
    await giveTurnsFor(draft, [there], hostIds(there))
  }
  const joined = there
  const moved = movePlaces(draft, loaded, joined, { people, isThere, reason })
  invitations.forEach((invitation) => sayYes(draft, as(joined, invitation)))
  const left: LoadedEvent = { ...loaded, place: null, booking: null }
  if (hold) {
    holdHosts(draft, left, hold)
    logEvent(draft, event, "left", { bookingId: booking.id })
  } else {
    const wasOn = event.status === "scheduled"
    const { changedBy: endedBy, userId: endedById } = draft.by
    clearRequest(draft, left)
    if (wasOn) {
      changeEvent(draft, event, { status: "cancelled", reason, endedBy, endedById })
      freeHosts(draft, [left])
    }
    logEvent(draft, event, wasOn ? "cancelled" : "left", { bookingId: booking.id })
  }
  setTimer(draft, { event, series: null })
  return moved
}

async function move(
  engine: Engine,
  asked: Parsed<"rescheduleBooking">
): Promise<{ shown: ShownBooking; overlaps: Overlap[] }> {
  const { config, now } = engine
  return changeOpened(engine, "rescheduleBooking", asked, config.inputs.rescheduleBooking, {
    allow: (opened, { eventId, allowConflicts }) => {
      const { standing } = dateIn(opened, eventId)
      requireTheirs(engine, isTheirs(standing))
      requireStaff(isStaff(standing) || !allowConflicts, "Only a host or manager can book over something else.")
    },
    by: byForDate(engine),
    work: async (draft, opened, input) => {
      const { eventId, startTime, toEventId, reason = null, allowConflicts = false } = input
      const { loaded, standing } = dateIn(opened, eventId)
      if (isWhole(opened.booking)) {
        throw new SchedulingError("CONFLICT", "This series is booked as a whole, so it has no single dates to move.")
      }
      if (toEventId !== undefined) {
        await moveToDate(draft, opened, { ...input, toEventId })
        return []
      }
      if (startTime === undefined || (isMadeByHost(loaded.event) && loaded.event.seriesId !== null)) {
        return refuseInput("Say which date of the series it moves to, with its `toEventId`.", ["toEventId"])
      }
      const { event, hosts, place, booking } = loaded
      const start = startTime.getTime()
      const isStaffAsking = isStaff(standing)
      const request = requestIn(hosts)
      const isProposed = request?.proposedStartTime?.getTime() === start
      const end =
        isProposed && request.proposedEndTime ? request.proposedEndTime.getTime() : start + minutesIn(event) * minute
      // A host can propose another length at the same start.
      const isSameTime = start === event.startTime.getTime() && (!isProposed || end === event.endTime.getTime())
      if (event.status === "scheduled" && isIn(place) && isSameTime) {
        return []
      }
      const refusal = whyNotReschedule(loaded, { now, isStaff: isStaffAsking })
      if (refusal) {
        refuse(refusal)
      }
      if (start <= now.getTime()) {
        refuse({ code: "CLOSED", message: "That time has passed." })
      }
      const time = { start, end }
      const asking = { now, isStaff: isStaffAsking, allowConflicts }
      const readWhoStays = async () => {
        const hold = event.status === "scheduled" ? await holdWithout(engine, loaded, [loaded]) : null
        const people = hold === null ? await loadPeople(engine, loaded) : []
        return { hold, people: people.filter((one) => one.place.id !== place.id) }
      }
      const [{ hold, people }, refs] = await Promise.all([
        readWhoStays(),
        hostsOf(engine, loaded),
        readNumbers(draft, [...hostIds(loaded), booking.userId].filter(isPresent))
      ])
      const isAlone = hold === null
      const found = await findToJoin(engine, loaded, start, { seats: seatsToMove(loaded, isAlone), people, asking })
      const toJoin = found?.joined ?? null
      const isThere = found?.isThere ?? (() => false)
      const invitations = found?.invitations ?? new Map<Placed, Placed>()
      await readNumbers(draft, Array.from(invitations.values(), ({ place: { userId } }) => userId).filter(isPresent))
      let current: Awaited<ReturnType<typeof readHostDays>> = []
      if (!toJoin) {
        const busy = withBreaks(start, end, event.settings)
        // While others keep the old event, its hosts still have that on.
        const reading = { leaveOut: isAlone ? [event] : [], draft }
        const [days, places] = await Promise.all([
          readHostDays(engine, { orgId: event.orgId, hosts: refs }, time, reading),
          allowConflicts ? anywhere : readPlacesOf(engine, loaded, time, { isAlone, known: draft.resources })
        ])
        current = days
        const team = { fixed: current, groups: [] }
        const bookable = bookableOf({ ...event, startTime, endTime: new Date(end) }, places)
        const then = teamAt(bookable, team, start, asking)
        if (allowConflicts) {
          // Someone who only hosts it can go over their own calendar, and not over another host's.
          const isOver = ({ userId }: Host) => standing.isManager || userId === engine.actor?.userId
          if (!then.pick({ isOver })) {
            refuse({ code: "TAKEN", message: "Someone else who hosts this isn't free then. Pick another time." })
          }
        } else if (isProposed) {
          // A time that a host proposed can be outside their hours. It still has to be free.
          if (!areFree(current, busy)) {
            refuse({ code: "TAKEN", message: "The time the host proposed was just taken. Pick another one." })
          }
        } else {
          const whyNot = then.whyNotOpen()
          const inTheWay = whyNot?.code === "TAKEN" ? places.inTheWay(time) : []
          if (inTheWay.length > 0) {
            refuseTaken(draft, [{ date: isAlone ? event.id : startTime.toISOString(), inTheWay }])
          }
          if (whyNot) {
            refuse(whyNot)
          }
        }
      }
      const isByBooker = draft.by.changedBy === "attendee"
      const status = statusBefore(loaded)
      const before = {
        previousEventId: event.id,
        previousStartTime: event.startTime,
        previousEndTime: event.endTime
      }
      const plan: Move = { ...time, reason, isByBooker, toJoin, hold, people, isThere, invitations }
      const staysInEvent = isAlone && !toJoin
      const moved = await (staysInEvent ? moveEvent : moveOut)(draft, loaded, plan)
      const { event: there } = moved
      // A host agrees to a time by picking or proposing it.
      const needsAnswer = there.settings.requiresConfirmation && !isStaffAsking && !isProposed
      const others = toJoin && holdOf(toJoin)
      const asked = needsAnswer ? askHosts(draft, [{ loaded: moved, others }], othersIn(opened, loaded)) : []
      if (!needsAnswer) {
        confirmPlace(draft, moved)
      }
      placeAt(draft, moved, { reason, isByBooker })
      if (staysInEvent) {
        // Also for the rows of whoever left, which say when the event is.
        bringEveryone(draft, moved, people, { reason, isMoved: true, except: [place] })
      }
      const details = there.id === event.id ? null : { previousEventId: event.id }
      logEvent(draft, there, "rescheduled", { bookingId: booking.id, details })
      setTimer(draft, { event: there, series: null })
      opened.events[opened.events.indexOf(loaded)] = moved
      // Whoever was invited there has their place on that booking now.
      const along = people.map((one) => invitations.get(one) ?? one)
      tellMoved(draft, opened, { moved, before, status, asked, reason, people: along })
      const overlaps = allowConflicts && !toJoin ? await readOverlaps(engine, [{ event: there, time }], current) : []
      return [...overlaps, ...(await overlapsOfResources(draft, allowConflicts))]
    }
  })
}

/** Where a booking went when this same move was made already, and that gave the date another event. */
async function findMoved(
  { db }: Engine,
  { bookingId, eventId, toEventId, startTime }: Parsed<"rescheduleBooking">
): Promise<string | null> {
  const entries = await db.findMany<LogRow>({
    model: logModel,
    where: [
      { field: "bookingId", value: bookingId },
      { field: "type", value: "rescheduled" }
    ]
  })
  const ids = entries
    .filter((entry) => entry.details?.["previousEventId"] === eventId && (toEventId ?? entry.eventId) === entry.eventId)
    .map((entry) => entry.eventId)
    .filter(isPresent)
  const events = await findIn<Pick<EventRow, "id">>(db, eventModel, "id", ids, [
    ...(startTime ? [{ field: "startTime", value: startTime }] : []),
    { from: attendeeModel, field: "eventId", matches: [{ field: "bookingId", value: bookingId }] }
  ])
  return events[0]?.id ?? null
}

export async function rescheduleBooking(
  config: Config,
  context: Context,
  asked: Parsed<"rescheduleBooking">
): Promise<ShownBooking & { overlaps: Overlap[] }> {
  const engine = engineOf(config, context)
  const moving = move(engine, asked).catch(async (error: unknown) => {
    const isGone = error instanceof SchedulingError && error.code === "NOT_FOUND"
    const eventId = isGone ? await findMoved(engine, asked) : null
    if (eventId === null) {
      throw error
    }
    return move(engine, { ...asked, eventId })
  })
  const { shown, overlaps } = await moving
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
      if (isMadeByHost(event) || event.settings.capacity !== null || booking.isInvited) {
        throw new SchedulingError("CONFLICT", "This isn't one person's to move. Move the event itself instead.")
      }
      const proposed = readProposal(answer, proposedTime, { now, event })
      const waiting = requestIn(hosts)
      if (!isStillOpen(loaded) || (event.status === "cancelled" && !isWaitingForTime(loaded))) {
        throw new SchedulingError("CONFLICT", "This was cancelled, so there's nothing to move.")
      }
      if (event.status === "cancelled" && answer !== "no") {
        throw new SchedulingError("CONFLICT", "The old time is already free. Propose another one, or cancel it.")
      }
      if (event.status === "scheduled" && event.startTime <= now) {
        refuse({ code: "CLOSED", message: "This has already started, so it can't be moved." })
      }
      const isSame = waiting?.answer === answer && waiting.comment === comment && isSameProposal(waiting, proposed)
      if (answer === "yes" ? !waiting : isSame) {
        return
      }
      if (proposed) {
        // It can be outside their hours, so it doesn't matter by which schedule they're booked.
        const refs = hostIds(loaded).map((userId) => ({ userId, scheduleId: null, lastTurnAt: null }))
        const [current, places] = await Promise.all([
          readHostDays(engine, { orgId: event.orgId, hosts: refs }, proposed, { leaveOut: [event], draft }),
          readPlacesOf(engine, loaded, proposed, { isAlone: true })
        ])
        if (!areFree(current, withBreaks(proposed.start, proposed.end, event.settings))) {
          refuse({ code: "TAKEN", message: "That time isn't free. Propose another one." })
        }
        const inTheWay = places.inTheWay(proposed)
        if (inTheWay.length > 0) {
          refuseTaken(draft, [{ date: event.id, inTheWay }])
        }
      }
      clearRequest(draft, loaded)
      const own = hosts.find(({ userId }) => userId === actor?.userId) ?? hosts[0]
      if (answer !== "yes" && own) {
        changePlace(draft, own, { answer, comment, ...toProposed(proposed), answeredAt: now })
      }
      const ending = { reason: null, endedBy: draft.by.changedBy, endedById: draft.by.userId }
      let along: readonly Placed[] = []
      if (answer === "no" && event.status === "scheduled") {
        along = (await loadPeople(engine, loaded)).filter((one) => one.place.id !== place.id)
        changeEvent(draft, event, { status: "cancelled", ...ending })
        freeHosts(draft, [loaded])
        if (along.length > 0) {
          freeEveryone(draft, loaded, along, ending, [place])
        }
        // A place stays theirs without the time. Someone who only asked for one is told no.
        const isAsked = place.status === "pending"
        setPlace(draft, loaded, place, { answerBy: null, ...(isAsked ? { status: "declined", ...ending } : {}) })
      } else {
        changePlace(draft, place, {})
      }
      logEvent(draft, event, "rescheduleRequested", { bookingId: booking.id })
      setTimer(draft, { event, series: null })
      const about = [{ loaded, before: {} }]
      const others = along.map((one) => as(loaded, one))
      send(draft, "booking.rescheduleRequested", {
        ...aboutBooking(engine, opened, opened.directory, about, others),
        answer,
        comment,
        proposedTime: proposedIn(proposed)
      })
    }
  })
  return shown
}
