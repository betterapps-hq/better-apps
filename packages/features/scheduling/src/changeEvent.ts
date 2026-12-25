import type { StandardSchemaV1 } from "better-apps"
import {
  eventViewer,
  isStaff,
  isStillTheirs,
  openEvent,
  showEvent,
  standingsIn,
  whoActs,
  type OpenEvent
} from "./access.js"
import { readOverlaps } from "./availability.js"
import { changeEvent, changePlace, logEvent, makeChange, send, type Draft } from "./change.js"
import { changesIn } from "./changesIn.js"
import { checkData, keptData, withoutUndefined, type Config } from "./config.js"
import { engineOf, findIn, membersAmong, requireActor, unique, type Context, type Engine } from "./engine.js"
import { forbid, refuseInput, SchedulingError } from "./errors.js"
import { hostsOf, readHostDays } from "./getAvailability.js"
import type { Parsed } from "./inputs.js"
import { longestEvent } from "./limits.js"
import { hostsIn, isBooked, peopleIn, readDirectory, type LoadedEvent } from "./load.js"
import { minute, readLocalTime } from "./localTime.js"
import { aboutBooking, aboutEvent, statusBefore } from "./messages.js"
import { isStillOpen, isWaitingForTime, refuse } from "./notice.js"
import { readNumbers } from "./numbers.js"
import { addHost, clearRequest, giveTurnsFor, hostIds, occupy, release, takeOffHosts, takeTurnsBack } from "./places.js"
import type { Overlap, ScheduledEvent, Viewer } from "./records.js"
import { confirmPlace } from "./requests.js"
import { canManage, runHook } from "./rules.js"
import { attendeeModel, type AttendeeRow, type EventRow, type EventSettings } from "./schema.js"
import { setTimer } from "./timers.js"
import { toEndedBy, toEvent, toHost } from "./views.js"

export type ShownEvent = { event: ScheduledEvent; viewer: Viewer }

export const showOpened = (engine: Engine, { loaded, directory, standing }: OpenEvent): ShownEvent => ({
  event: showEvent(loaded, directory, standing),
  viewer: eventViewer(engine, loaded, directory, standing)
})

export async function getEvent(config: Config, context: Context, { eventId }: Parsed<"getEvent">): Promise<ShownEvent> {
  const engine = engineOf(config, context)
  return showOpened(engine, await openEvent(engine, eventId))
}

function requireStaffOf(engine: Engine, { standing }: OpenEvent): void {
  if (!isStaff(standing)) {
    requireActor(engine)
    forbid("Only its hosts and managers can change this event.")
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
      return { ...showOpened(engine, opened), overlaps }
    },
    whoActs(engine, null, before.standing)
  )
}

const hasStarted = ({ startTime }: EventRow, now: Date) => startTime <= now

/** The start someone typed, as a moment. Local time is read in the event's own zone. */
function readStart(startTime: Date | string, timeZone: string): Date {
  return startTime instanceof Date
    ? startTime
    : (readLocalTime(startTime, timeZone) ??
        refuseInput("That time doesn't exist on that day, since the clocks change.", ["startTime"]))
}

const hasSomeoneIn = async (engine: Engine, loaded: LoadedEvent) =>
  isBooked(loaded) && isStillOpen(loaded) && isStillTheirs(engine, loaded.booking, loaded.event.orgId)

type EventFields = Pick<EventRow, "title" | "description" | "timeZone" | "data" | "startTime" | "endTime" | "status"> &
  EventSettings

const fieldsOf = (event: EventRow): EventFields => {
  const { title, description, timeZone, data, startTime, endTime, status, settings } = event
  return { ...settings, title, description, timeZone, data, startTime, endTime, status }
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

/** Adds hosts to an event. Hosting it isn't enough for that: the caller has to manage it with everyone who's in it then. */
async function addHosts(draft: Draft, opened: OpenEvent, added: readonly string[]): Promise<void> {
  const { engine } = draft
  const { loaded } = opened
  const { event } = loaded
  const [members, earlier] = await Promise.all([
    membersAmong(engine, added, event.orgId),
    findIn<AttendeeRow>(engine.db, attendeeModel, "userId", added, [
      { field: "eventId", value: event.id },
      { field: "role", value: "host" }
    ])
  ])
  if (!added.every((userId) => members.has(userId))) {
    refuseInput("Every host has to be a member of the organization.", ["hosts"])
  }
  const rows = added.map((userId) =>
    addHost(draft, event, userId, {
      earlier: earlier.find((row) => row.userId === userId),
      answerBy: loaded.place?.answerBy ?? null
    })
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
    const { eventId: _, reason = null, status, startTime, durationMinutes, hosts, data, ...others } = input
    const { added, removed } = swapOf(loaded, hosts)
    const isSwapped = added.length + removed.length > 0
    const { title, description, timeZone, ...settings } = withoutUndefined(others)
    const isForNew = isSwapped || startTime !== undefined || durationMinutes !== undefined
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
      data: data === undefined ? undefined : keptData(config.options.data?.event, data, "data")
    })
    const before = fieldsOf(event)
    const statusThen = isBooked(loaded) ? statusBefore(loaded) : null
    const { previousLocation, ...times } = {
      previousStartTime: event.startTime,
      previousEndTime: event.endTime,
      previousLocation: event.settings.location
    }
    const changed = [
      ...changesIn(before, { ...settings, ...update, status: isBack ? "scheduled" : event.status }),
      ...(isSwapped ? ["hosts"] : [])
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
    if (isBack && !(await hasSomeoneIn(engine, loaded))) {
      throw new SchedulingError("CONFLICT", "Nobody has a place in this any more, so it can't come back.")
    }
    await readNumbers(draft, [...(isSetAgain ? hostIds(loaded) : []), ...added])
    changeEvent(draft, event, {
      ...update,
      settings: { ...event.settings, ...settings },
      reason,
      changedAlone: unique([...event.changedAlone, ...changed.filter((name) => name !== "status")]),
      ...(isBack ? { status: "scheduled", endedBy: null, endedById: null } : {})
    })
    takeOffHosts(draft, loaded, removed)
    const asked = isSetAgain && isBooked(loaded) && loaded.place.status !== "confirmed" ? loaded : null
    if (asked) {
      // A host agrees to a time by picking it.
      confirmPlace(draft, asked)
    }
    if (isSetAgain) {
      clearRequest(draft, loaded)
      occupy(draft, loaded, { isByBooker: false })
    }
    if (isSwapped) {
      const actorId = engine.actor?.userId ?? null
      opened.directory = await readDirectory(engine, [...peopleIn([loaded]), ...added, ...removed, actorId])
    }
    if (added.length > 0) {
      await addHosts(draft, opened, added)
    }
    if (added.length > 0 || isBack) {
      await giveTurnsFor(draft, loaded, isBack ? hostIds(loaded) : added)
    }
    if (removed.length > 0 && !isBack) {
      takeTurnsBack(draft, [loaded], removed)
    }
    if (loaded.place) {
      changePlace(draft, loaded.place, isSetAgain ? { reason } : {})
    }
    logEvent(draft, event, isMoved ? "rescheduled" : "updated")
    setTimer(draft, event)
    const { directory } = opened
    const about = aboutEvent(engine, loaded, directory)
    send(draft, "event.updated", {
      ...about,
      changed,
      reason,
      previousLocation: changed.includes("location") ? previousLocation : null,
      addedHosts: added.map((userId) => toHost(directory, userId)),
      removedHosts: removed.map((userId) => toHost(directory, userId))
    })
    if (isMoved) {
      send(draft, "event.rescheduled", {
        ...about,
        event: { ...about.event, ...times },
        reason,
        rescheduledBy: toEndedBy(directory, loaded.booking, draft.by.changedBy, draft.by.userId)
      })
    }
    if (asked) {
      const { booking } = asked
      const events = [{ loaded: asked, before: statusThen ?? {} }]
      send(draft, "booking.confirmed", aboutBooking(engine, { booking, events: [asked] }, directory, events))
    }
    if (isSwapped) {
      // Someone who took themselves off isn't its host any more.
      const [standing] = await standingsIn(engine, [loaded], directory)
      opened.standing = standing ?? opened.standing
    }
    if (!isSetAgain && added.length === 0) {
      return []
    }
    // A host can put something on top of their own events, so this says what's there and refuses nothing.
    const time = { start: event.startTime.getTime(), end: event.endTime.getTime() }
    const current = await hostsOf(engine, loaded)
    const placed = current.filter(({ userId }) => isSetAgain || added.includes(userId))
    // The calendar of whoever hosted it can still have it at its old time, which isn't in the way.
    const { previousStartTime, previousEndTime } = times
    const days = await readHostDays(engine, { orgId: event.orgId, hosts: placed }, time, {
      id: event.id,
      startTime: previousStartTime,
      endTime: previousEndTime,
      newHostIds: added
    })
    return readOverlaps(engine, event, time, days)
  }
  const check = async (input: typeof asked) => {
    const data = input.data === undefined ? null : await checkData(config.options.data?.event, input.data, "data")
    return { ...input, data: data ?? undefined }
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
      const previous = isBooked(loaded) ? statusBefore(loaded) : {}
      const isTold = isBooked(loaded) && isStillOpen(loaded)
      const { changedBy, userId } = draft.by
      const ending = { reason, endedBy: changedBy, endedById: userId }
      changeEvent(draft, row, { status: "cancelled", ...ending })
      if (isTold && loaded.place.status !== "confirmed") {
        // They never had a place, so they don't get one when this comes back.
        changePlace(draft, loaded.place, { status: "cancelled", ...ending })
      }
      clearRequest(draft, loaded)
      release(draft, [loaded])
      logEvent(draft, row, "cancelled")
      setTimer(draft, row)
      const { event: record, people } = aboutEvent(engine, loaded, directory, () => isTold)
      send(draft, "event.cancelled", {
        event: record,
        people: people.map((person) => ({ ...person, ...previous })),
        reason,
        endedBy: toEndedBy(directory, loaded.booking, changedBy, userId)
      })
    }
  )
  return { event, viewer }
}
