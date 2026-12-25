import type { Actor } from "better-apps"
import { canBookEvent, eventViewer, showEvent, standingsIn } from "./access.js"
import { readOverlaps } from "./availability.js"
import { byStaff, logEvent, makeChange, send } from "./change.js"
import { readStart } from "./changeEvent.js"
import { checkData, keptData, type Config } from "./config.js"
import { engineOf, orgOf, requireActor, type Context, type Engine } from "./engine.js"
import { forbid, refuseInput } from "./errors.js"
import { withSettings } from "./eventTypes.js"
import { readHostDays } from "./getAvailability.js"
import type { Parsed } from "./inputs.js"
import { readDirectory, type Directory } from "./load.js"
import { minute } from "./localTime.js"
import { aboutEvent } from "./messages.js"
import { addEvent, emptyEvent, eventRow, type NewEvent } from "./newEvent.js"
import { refuse } from "./notice.js"
import { readNumbers } from "./numbers.js"
import type { Overlap, ScheduledEvent, Viewer } from "./records.js"
import { canManage, requireMembers, runHook } from "./rules.js"
import { setTimer } from "./timers.js"
import { toEvent, toHost } from "./views.js"

type Wanted = { fields: NewEvent; hostIds: string[]; directory: Directory }

/** Works out what someone wants to put on the calendar. */
async function prepare(engine: Engine, input: Parsed<"createEvent">, actor: Actor | null): Promise<Wanted> {
  const { config, now } = engine
  const { durationMinutes: usual, ...defaults } = config.eventSettings
  const { title, description, hosts, startTime, durationMinutes, timeZone, data, orgId, ...settings } = input
  const hostIds =
    hosts?.map(({ userId }) => userId) ?? (actor ? [actor.userId] : refuseInput("Name who hosts it.", ["hosts"]))
  const directory = await readDirectory(engine, [...hostIds, actor?.userId ?? null])
  const zone = timeZone ?? directory.schedules.get(hostIds[0] ?? "")?.timeZone ?? "UTC"
  const start = readStart(startTime, zone)
  if (start <= now) {
    refuse({ code: "CLOSED", message: "That time has passed. Pick one that's still ahead." })
  }
  return {
    hostIds,
    directory,
    fields: {
      orgId: orgId ?? orgOf(actor),
      eventTypeId: null,
      title,
      description: description ?? null,
      startTime: start,
      endTime: new Date(start.getTime() + (durationMinutes ?? usual) * minute),
      timeZone: zone,
      settings: withSettings(defaults, settings),
      data: keptData(config.options.data?.event, data, "data"),
      createdBy: actor?.userId ?? null
    }
  }
}

/** Whether someone can put an event on the calendar. It has no `id` yet when the app's rule is asked. */
async function canMake(engine: Engine, { fields, hostIds, directory }: Wanted): Promise<boolean> {
  const record = toEvent(emptyEvent(engine, eventRow(engine, fields), []), directory)
  const hosts = hostIds.map((userId) => toHost(directory, userId))
  return canManage(engine, { event: { ...record, id: null, hosts } }, hostIds)
}

/** Whether the caller can make an event that they host themselves. */
export async function canCreateEvent(engine: Engine, orgId: string): Promise<boolean> {
  const { actor, config, now } = engine
  if (!actor) {
    return engine.trusted
  }
  const { durationMinutes, ...settings } = config.eventSettings
  const fields: NewEvent = {
    orgId,
    eventTypeId: null,
    title: "",
    description: null,
    startTime: now,
    endTime: new Date(now.getTime() + durationMinutes * minute),
    timeZone: "UTC",
    settings,
    data: config.options.data?.event ? {} : null,
    createdBy: actor.userId
  }
  return canMake(engine, { fields, hostIds: [actor.userId], directory: { users: new Map(), schedules: new Map() } })
}

export async function createEvent(
  config: Config,
  context: Context,
  asked: Parsed<"createEvent">
): Promise<{ event: ScheduledEvent; viewer: Viewer; overlaps: Overlap[] }> {
  const engine = engineOf(config, context)
  const actor = engine.trusted ? null : requireActor(engine)
  if (!engine.trusted && asked.orgId !== undefined) {
    refuseInput("Only the app's server can say which organization it's for.", ["orgId"])
  }
  const data = await checkData(config.options.data?.event, asked.data, "data")
  const checked = { ...asked, data: data ?? undefined }
  if (!(await canMake(engine, await prepare(engine, checked, actor)))) {
    forbid("You can't make this event.")
  }
  const input = await runHook(engine, "createEvent", checked, config.inputs.createEvent)
  const { fields, hostIds, directory } = await prepare(engine, input, actor)
  await requireMembers(engine, hostIds, fields.orgId)
  return makeChange(
    engine,
    async (draft) => {
      await readNumbers(draft, hostIds)
      const loaded = addEvent(draft, fields, hostIds)
      const { event } = loaded
      logEvent(draft, event, "created")
      setTimer(draft, event)
      send(draft, "event.created", aboutEvent(engine, loaded, directory, []))
      // A host can put something on top of their own events, so this says what's there and refuses nothing.
      const time = { start: event.startTime.getTime(), end: event.endTime.getTime() }
      const refs = hostIds.map((userId) => ({ userId, scheduleId: null, lastTurnAt: null }))
      const days = await readHostDays(engine, { orgId: event.orgId, hosts: refs }, time)
      const [standing] = await standingsIn(engine, [loaded], directory)
      const opened = { loaded, directory, standing: standing! }
      const viewer = eventViewer(engine, { ...opened, canBook: await canBookEvent(engine, opened) })
      return {
        event: showEvent(loaded, directory, opened.standing),
        viewer,
        overlaps: await readOverlaps(engine, event, time, days)
      }
    },
    byStaff(engine)
  )
}
