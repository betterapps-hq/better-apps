import type { StandardSchemaV1 } from "better-apps"
import { eventViewer, isStaff, isStillTheirs, openEvent, showEvent, whoActs, type OpenEvent } from "./access.js"
import { readOverlaps } from "./availability.js"
import { changeEvent, changePlace, logEvent, makeChange, send, type Draft } from "./change.js"
import { changesIn } from "./changesIn.js"
import { checkData, keptData, withoutUndefined, type Config } from "./config.js"
import { engineOf, requireActor, unique, type Context, type Engine } from "./engine.js"
import { forbid, refuseInput, SchedulingError } from "./errors.js"
import { hostsOf, readFreeHosts } from "./getAvailability.js"
import type { Parsed } from "./inputs.js"
import { longestEvent } from "./limits.js"
import { isBooked, type LoadedEvent } from "./load.js"
import { minute, readLocalTime } from "./localTime.js"
import { aboutEvent, statusBefore } from "./messages.js"
import { isWaitingForTime, refuse } from "./notice.js"
import { readNumbers } from "./numbers.js"
import { clearRequest, hostIds, occupy, release } from "./places.js"
import type { Overlap, ScheduledEvent, Viewer } from "./records.js"
import { runHook } from "./rules.js"
import type { EventRow, EventSettings } from "./schema.js"
import { setTimer } from "./timers.js"
import { toEndedBy, toEvent } from "./views.js"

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

/** Opens an event for its hosts and managers, asks the app's hook, and then works the change out on what's there now. */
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
  return makeChange(
    engine,
    async (draft) => {
      const opened = await openEvent(engine, asked.eventId)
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

const hasSomeoneIn = async (engine: Engine, { event, place, booking }: LoadedEvent) =>
  booking !== null && place?.status === "confirmed" && isStillTheirs(engine, booking, event.orgId)

type EventFields = Pick<EventRow, "title" | "description" | "timeZone" | "data" | "startTime" | "endTime" | "status"> &
  EventSettings

const fieldsOf = (event: EventRow): EventFields => {
  const { title, description, timeZone, data, startTime, endTime, status, settings } = event
  return { ...settings, title, description, timeZone, data, startTime, endTime, status }
}

export async function updateEvent(
  config: Config,
  context: Context,
  asked: Parsed<"updateEvent">
): Promise<ShownEvent & { overlaps: Overlap[] }> {
  const engine = engineOf(config, context)
  const { now } = engine
  const work = async (draft: Draft, opened: OpenEvent, input: Parsed<"updateEvent">) => {
    const { loaded, directory } = opened
    const { event } = loaded
    const { eventId: _, reason = null, status, startTime, durationMinutes, data, ...others } = input
    const { title, description, timeZone, ...settings } = withoutUndefined(others)
    if (event.status === "cancelled" && status === undefined && (startTime ?? durationMinutes) !== undefined) {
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
    const { previousLocation, ...times } = {
      previousStartTime: event.startTime,
      previousEndTime: event.endTime,
      previousLocation: event.settings.location
    }
    const changed = changesIn(before, { ...settings, ...update, status: isBack ? "scheduled" : event.status })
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
    if (isSetAgain) {
      await readNumbers(draft, hostIds(loaded))
    }
    changeEvent(draft, event, {
      ...update,
      settings: { ...event.settings, ...settings },
      reason,
      changedAlone: unique([...event.changedAlone, ...changed.filter((name) => name !== "status")]),
      ...(isBack ? { status: "scheduled", endedBy: null, endedById: null } : {})
    })
    if (isSetAgain) {
      clearRequest(draft, loaded)
      occupy(draft, loaded, { isByBooker: false })
    }
    if (loaded.place) {
      changePlace(draft, loaded.place, isSetAgain ? { reason } : {})
    }
    logEvent(draft, event, isMoved ? "rescheduled" : "updated")
    setTimer(draft, event)
    const about = aboutEvent(engine, loaded, directory)
    send(draft, "event.updated", {
      ...about,
      changed,
      reason,
      previousLocation: changed.includes("location") ? previousLocation : null
    })
    if (isMoved) {
      send(draft, "event.rescheduled", {
        ...about,
        event: { ...about.event, ...times },
        reason,
        rescheduledBy: toEndedBy(directory, loaded.booking, draft.by.changedBy, draft.by.userId)
      })
    }
    if (!isSetAgain) {
      return []
    }
    // A host can put something on top of their own events, so this says what's there and refuses nothing.
    const time = { start: event.startTime.getTime(), end: event.endTime.getTime() }
    const refs = { orgId: event.orgId, hosts: await hostsOf(engine, loaded) }
    // The app's calendar can still have it at its old time, which isn't in the way.
    const { previousStartTime, previousEndTime } = times
    const hosts = await readFreeHosts(engine, refs, time, {
      id: event.id,
      startTime: previousStartTime,
      endTime: previousEndTime
    })
    return readOverlaps(engine, event, time, hosts)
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
    (draft, { loaded, directory }, { reason = null }) => {
      const { event: row } = loaded
      if (row.status === "cancelled" && !isWaitingForTime(loaded)) {
        return
      }
      if (row.status === "scheduled" && hasStarted(row, engine.now)) {
        refuse({ code: "CLOSED", message: "This has already started, so it can't be cancelled." })
      }
      const previous = isBooked(loaded) ? statusBefore(loaded) : {}
      const { changedBy, userId } = draft.by
      changeEvent(draft, row, { status: "cancelled", reason, endedBy: changedBy, endedById: userId })
      clearRequest(draft, loaded)
      release(draft, loaded)
      logEvent(draft, row, "cancelled")
      setTimer(draft, row)
      const { event: record, people } = aboutEvent(engine, loaded, directory)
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
