import type { StandardSchemaV1 } from "better-apps"
import { eventViewer, isStaff, openEvent, showEvent, standingsIn, whoActs, whoLeft, type OpenEvent } from "./access.js"
import { readOverlaps } from "./availability.js"
import { changeEvent, logEvent, placeEvent, send, type Draft } from "./change.js"
import { changesIn, isSame } from "./changesIn.js"
import { checkData, keptData, withoutUndefined, type Config } from "./config.js"
import { engineOf, findIn, requireActor, unique, type Context, type Engine } from "./engine.js"
import { forbid, refuseInput, SchedulingError } from "./errors.js"
import { setResources } from "./eventResources.js"
import { withSettings } from "./eventTypes.js"
import { hostsOf, readHostDays } from "./getAvailability.js"
import type { Parsed } from "./inputs.js"
import { longestEvent } from "./limits.js"
import {
  as,
  hostsIn,
  isInWhole,
  isMadeByHost,
  loadPeople,
  peopleIn,
  readDirectory,
  type LoadedEvent,
  type Placed
} from "./load.js"
import { minute, readLocalTime } from "./localTime.js"
import { makeChange } from "./makeChange.js"
import { aboutConfirmed, aboutEvent, statusBefore } from "./messages.js"
import { isStillOpen, isWaitingForTime, refuse, refuseSeriesSettings } from "./notice.js"
import { readNumbers } from "./numbers.js"
import {
  addHost,
  bringEveryone,
  clearRequest,
  freeEveryone,
  freeHosts,
  giveTurnsFor,
  holdHosts,
  hostIds,
  occupyHosts,
  setPlace,
  takeOffHosts,
  takeTurnsBack,
  touchEveryone,
  watch
} from "./places.js"
import type { Overlap, ScheduledEvent, Viewer } from "./records.js"
import { canManage, requireMembers, runHook } from "./rules.js"
import { attendeeModel, type AttendeeRow, type EventRow, type EventSettings } from "./schema.js"
import { overlapsOfResources } from "./settleResources.js"
import { setTimer } from "./timers.js"
import { toEndedBy, toEvent, toHost } from "./views.js"
import { passOn } from "./waitlist.js"
import { endRequests, hasDateAhead, isHopeful, noLonger } from "./wholeSeries.js"

export type ShownEvent = { event: ScheduledEvent; viewer: Viewer }

export const showOpened = (engine: Engine, opened: OpenEvent): ShownEvent => ({
  event: showEvent(opened.loaded, opened.directory, opened.standing),
  viewer: eventViewer(engine, opened)
})

export async function getEvent(config: Config, context: Context, { eventId }: Parsed<"getEvent">): Promise<ShownEvent> {
  const engine = engineOf(config, context)
  return showOpened(engine, await openEvent(engine, eventId))
}

export function requireStaffOf(
  engine: Engine,
  { standing }: OpenEvent,
  message = "Only its hosts and managers can change this event."
): void {
  if (!isStaff(standing)) {
    requireActor(engine)
    forbid(message)
  }
}

/**
 * Opens an event for its hosts and managers, asks the app's hook, and then works the change out. When something else
 * changed the event meanwhile, it's opened again.
 */
async function changeOpened<Input extends { eventId: string }>(
  engine: Engine,
  name: string,
  asked: Input,
  schema: StandardSchemaV1<unknown, Input>,
  work: (draft: Draft, opened: OpenEvent, input: Input) => Promise<Overlap[] | void> | Overlap[] | void,
  check?: (asked: Input) => Promise<Input>
): Promise<ShownEvent & { overlaps: Overlap[] }> {
  const before = await openEvent(engine, asked.eventId)
  requireStaffOf(engine, before)
  const input = await runHook(engine, name, check ? await check(asked) : asked, schema, {
    event: toEvent(before.loaded, before.directory)
  })
  let first: OpenEvent | null = before
  return makeChange(
    engine,
    async (draft) => {
      const opened = first ?? (await openEvent(engine, asked.eventId))
      first = null
      requireStaffOf(engine, opened)
      const overlaps = (await work(draft, opened, input)) ?? []
      await passOn(draft)
      return { ...showOpened(engine, opened), overlaps }
    },
    whoActs(engine, null, before.standing)
  )
}

const hasStarted = ({ startTime }: EventRow, now: Date) => startTime <= now

/** The start someone typed, as a moment. Local time is read in the event's own zone. */
export function readStart(startTime: Date | string, timeZone: string): Date {
  return startTime instanceof Date
    ? startTime
    : (readLocalTime(startTime, timeZone) ??
        refuseInput("That time doesn't exist on that day, since the clocks change.", ["startTime"]))
}

/** Everyone to tell about an event: who's in it, who was asked to come, and whoever a host asks for another time. */
async function readEveryone(engine: Engine, loaded: LoadedEvent, isEnding = false): Promise<Placed[]> {
  const people = await loadPeople(engine, loaded, undefined, { isEnding })
  const { maker } = loaded
  const isLeftOut = maker !== null && !people.some(({ place }) => place.id === maker.place.id)
  return isLeftOut && isStillOpen(as(loaded, maker)) ? [maker, ...people] : people
}

type EventFields = Pick<
  EventRow,
  "title" | "description" | "timeZone" | "metadata" | "startTime" | "endTime" | "status"
> &
  EventSettings

const fieldsOf = (event: EventRow): EventFields => {
  const { title, description, timeZone, metadata, startTime, endTime, status, settings } = event
  return { ...settings, title, description, timeZone, metadata, startTime, endTime, status }
}

/** Who's added to an event and who's taken off, by their user ids. */
type Swap = { added: string[]; removed: string[] }

function swapOf(loaded: LoadedEvent, hosts: readonly { userId: string }[] | undefined): Swap {
  const [before, after] = [hostIds(loaded), hosts?.map(({ userId }) => userId)]
  return after
    ? {
        added: after.filter((userId) => !before.includes(userId)),
        removed: before.filter((userId) => !after.includes(userId))
      }
    : { added: [], removed: [] }
}

/**
 * Adds hosts to an event. Hosting it isn't enough for that: the caller has to manage it with everyone who's in it then.
 */
async function addHosts(
  draft: Draft,
  opened: OpenEvent,
  added: readonly string[],
  answerBy: Date | null
): Promise<void> {
  const { engine } = draft
  const { loaded } = opened
  const { event } = loaded
  const [earlier] = await Promise.all([
    findIn<AttendeeRow>(engine.db, attendeeModel, "userId", added, [
      { field: "eventId", value: event.id },
      { field: "role", value: "host" }
    ]),
    requireMembers(engine, added, event.orgId)
  ])
  const rows = added.map((userId) =>
    addHost(draft, event, userId, { earlier: earlier.find((row) => row.userId === userId), answerBy })
  )
  loaded.hosts = hostsIn([...loaded.hosts, ...rows])
  if (!(await canManage(engine, { event: toEvent(loaded, opened.directory) }, hostIds(loaded)))) {
    requireActor(engine)
    forbid("You can't give this event to those hosts.")
  }
}

export async function updateEvent(
  config: Config,
  context: Context,
  asked: Parsed<"updateEvent">
): Promise<ShownEvent & { overlaps: Overlap[] }> {
  const engine = engineOf(config, context)
  const { now } = engine
  const work = async (draft: Draft, opened: OpenEvent, input: Parsed<"updateEvent">) => {
    const { loaded } = opened
    const { event } = loaded
    const { eventId: _, reason = null, status, startTime, durationMinutes, hosts, metadata, ...rest } = input
    const { resourceIds = loaded.resourceIds, allowConflicts, ...others } = rest
    const isWhole = isInWhole(loaded)
    if (isWhole) {
      refuseSeriesSettings(input)
    }
    const { added, removed } = swapOf(loaded, hosts)
    const isSwapped = added.length + removed.length > 0
    const { title, description, timeZone, ...typed } = others
    const settings = withSettings(event.settings, typed)
    const previousResourceIds = isSame(resourceIds, loaded.resourceIds) ? null : loaded.resourceIds
    const isForNew =
      isSwapped || startTime !== undefined || durationMinutes !== undefined || previousResourceIds !== null
    if (event.status === "cancelled" && status === undefined && isForNew) {
      throw new SchedulingError("CONFLICT", 'This event was cancelled. Send `status: "scheduled"` to bring it back.')
    }
    const isBack = event.status === "cancelled" && status === "scheduled"
    const length =
      durationMinutes === undefined ? event.endTime.getTime() - event.startTime.getTime() : durationMinutes * minute
    if (length > longestEvent * minute) {
      refuseInput("An event can last 14 days at most.", ["durationMinutes"])
    }
    const start = startTime === undefined ? event.startTime : readStart(startTime, timeZone ?? event.timeZone)
    const update = withoutUndefined({
      title,
      description,
      timeZone,
      startTime: start,
      endTime: new Date(start.getTime() + length),
      metadata: metadata === undefined ? undefined : keptData(config.options.metadata?.event, metadata, "metadata")
    })
    const { previousLocation, ...times } = {
      previousStartTime: event.startTime,
      previousEndTime: event.endTime,
      previousLocation: event.settings.location
    }
    const changed = [
      ...changesIn(fieldsOf(event), { ...settings, ...update, status: isBack ? "scheduled" : event.status }),
      ...(isSwapped ? ["hosts"] : []),
      ...(previousResourceIds ? ["resourceIds"] : [])
    ]
    if (changed.length === 0) {
      return []
    }
    const isMoved = changed.includes("startTime") || changed.includes("endTime")
    const isSetAgain = isMoved || isBack
    if (hasStarted(event, now) && !isBack && !isWaitingForTime(loaded)) {
      refuse({ code: "CLOSED", message: "This has already started, so it can't be changed." })
    }
    if (isSetAgain && start <= now) {
      refuse({ code: "CLOSED", message: "That time has passed. Pick one that's still ahead." })
    }
    await readNumbers(draft, [...(isSetAgain ? hostIds(loaded) : []), ...added])
    const everyone = await readEveryone(engine, loaded)
    // In a series that's booked as a whole, everyone who's still in the series is in it again.
    const gone = isBack && !isWhole ? await whoLeft(engine, everyone, event.orgId) : []
    const people = everyone.filter((one) => !gone.includes(one))
    if (isBack && !isMadeByHost(event) && people.every(({ booking }) => booking.isInvited)) {
      throw new SchedulingError("CONFLICT", "Nobody has a place in this any more, so it can't come back.")
    }
    // A host agrees to a time by picking it, so whoever waits for one gets their place.
    const isWaiting = ({ place }: Placed) => place.status === "pending" || place.status === "declined"
    const asking = (isSetAgain && !isWhole ? people.filter(isWaiting) : []).map((one) => ({
      one,
      before: statusBefore(as(loaded, one))
    }))
    const heldUntil = isSetAgain ? null : (loaded.hosts[0]?.answerBy ?? null)

    placeEvent(draft, loaded, {
      ...update,
      settings,
      // Why it was cancelled stays while it is.
      ...(event.status === "scheduled" || isBack ? { reason } : {}),
      changedAlone: unique([...event.changedAlone, ...changed.filter((name) => name !== "status")]),
      ...(isBack ? { status: "scheduled", endedBy: null, endedById: null } : {})
    })
    if (previousResourceIds) {
      setResources(draft, loaded, resourceIds)
    }
    const taken = await overlapsOfResources(draft, allowConflicts)
    takeOffHosts(draft, loaded, removed)
    for (const { place } of gone) {
      const { changedBy: endedBy, userId: endedById } = draft.by
      setPlace(draft, loaded, place, { status: "cancelled", reason: null, endedBy, endedById })
    }
    if (isSetAgain) {
      clearRequest(draft, loaded)
      holdHosts(draft, loaded, "forGood")
      occupyHosts(draft, loaded)
      // Someone whom a host told no, and who still waited for another time.
      const back = people.map(({ place }) => place).filter((place) => place.status === "declined")
      for (const place of back) {
        const ending = { endedBy: null, endedById: null }
        setPlace(draft, loaded, place, { status: "confirmed", answerBy: null, reason, ...ending })
      }
      const except = [...gone.map(({ place }) => place), ...back]
      bringEveryone(draft, loaded, people, { reason, isMoved, except })
    } else {
      touchEveryone(draft, loaded, people)
    }
    if (isSwapped) {
      const actorId = engine.actor?.userId ?? null
      opened.directory = await readDirectory(engine, [...peopleIn([loaded]), ...added, ...removed, actorId])
    }
    if (added.length > 0) {
      await addHosts(draft, opened, added, heldUntil)
    }
    if (added.length > 0 || isBack) {
      await giveTurnsFor(draft, [loaded], isBack ? hostIds(loaded) : added)
    }
    if (removed.length > 0 && !isBack) {
      takeTurnsBack(draft, [loaded], removed)
    }
    logEvent(draft, event, isMoved ? "rescheduled" : "updated")
    setTimer(draft, loaded)
    if (!isWhole) {
      // With more seats there's room for whoever is next, and at another time its waitlist can close.
      watch(draft, loaded)
    }

    const { directory } = opened
    const about = aboutEvent(engine, loaded, directory, people)
    send(draft, "event.updated", {
      ...about,
      changed,
      reason,
      previousLocation: changed.includes("location") ? previousLocation : null,
      previousResourceIds,
      addedHosts: added.map((userId) => toHost(directory, userId)),
      removedHosts: removed.map((userId) => toHost(directory, userId))
    })
    if (isMoved) {
      send(draft, "event.rescheduled", {
        ...about,
        event: { ...about.event, ...times },
        reason,
        rescheduledBy: toEndedBy(directory, null, draft.by.changedBy, draft.by.userId)
      })
    }
    for (const { one, before } of asking) {
      const date = as(loaded, one)
      const booked = { booking: one.booking, events: [date], invitationComment: null }
      send(draft, "booking.confirmed", aboutConfirmed(engine, booked, directory, [{ loaded: date, before }]))
    }
    if (isSwapped) {
      // Someone who took themselves off isn't its host any more.
      const [standing] = await standingsIn(engine, [loaded], directory)
      opened.standing = standing ?? opened.standing
    }
    if (!isSetAgain && added.length === 0) {
      return taken
    }
    // A host can put something on top of their own events, so this says what's there and refuses nothing.
    const time = { start: event.startTime.getTime(), end: event.endTime.getTime() }
    const current = await hostsOf(engine, loaded)
    const placed = current.filter(({ userId }) => isSetAgain || added.includes(userId))
    // The calendar of whoever hosted it can still have it at its old time, which isn't in the way.
    const { previousStartTime, previousEndTime } = times
    const days = await readHostDays(engine, { orgId: event.orgId, hosts: placed }, time, [
      { id: event.id, startTime: previousStartTime, endTime: previousEndTime, newHostIds: added }
    ])
    return [...(await readOverlaps(engine, [{ event, time }], days)), ...taken]
  }
  const check = async (input: typeof asked) => {
    const metadata =
      input.metadata === undefined ? null : await checkData(config.options.metadata?.event, input.metadata, "metadata")
    return { ...input, metadata: metadata ?? undefined }
  }
  return changeOpened(engine, "updateEvent", asked, config.inputs.updateEvent, work, check)
}

export async function cancelEvent(config: Config, context: Context, asked: Parsed<"cancelEvent">): Promise<ShownEvent> {
  const engine = engineOf(config, context)
  const { event, viewer } = await changeOpened(
    engine,
    "cancelEvent",
    asked,
    config.inputs.cancelEvent,
    async (draft, { loaded, directory }, { reason = null }) => {
      const { event: row } = loaded
      if (row.status === "cancelled" && !isWaitingForTime(loaded)) {
        return
      }
      if (row.status === "scheduled" && hasStarted(row, engine.now)) {
        refuse({ code: "CLOSED", message: "This has already started, so it can't be cancelled." })
      }
      const isLastOfWhole = isInWhole(loaded) && !(await hasDateAhead(engine, row))
      const people = await readEveryone(engine, loaded, !isInWhole(loaded) || isLastOfWhole)
      const before = people.map((one) => statusBefore(as(loaded, one)))
      const { changedBy, userId } = draft.by
      const ending = { reason, endedBy: changedBy, endedById: userId }
      changeEvent(draft, row, { status: "cancelled", ...ending })
      // Whoever waited for another time gives that up with it.
      const waiting = people.map(({ place }) => place).filter(({ status }) => status === "declined")
      waiting.forEach((place) => setPlace(draft, loaded, place, { status: "cancelled", ...ending }))
      freeEveryone(draft, loaded, people, ending, waiting)
      if (loaded.series && isLastOfWhole) {
        endRequests(draft, loaded.series.series, ending)
        const asked = people.filter(({ place }) => isHopeful(place))
        asked.forEach(({ place, booking }) => [place, booking].forEach((one) => Object.assign(one, noLonger(ending))))
      }
      clearRequest(draft, loaded)
      freeHosts(draft, [loaded])
      logEvent(draft, row, "cancelled")
      setTimer(draft, loaded)
      const about = aboutEvent(engine, loaded, directory, people)
      send(draft, "event.cancelled", {
        event: about.event,
        people: about.people.map((person, index) => ({ ...person, ...before[index] })),
        reason,
        endedBy: toEndedBy(directory, null, changedBy, userId)
      })
    }
  )
  return { event, viewer }
}
