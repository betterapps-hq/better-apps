import type { Actor } from "better-apps"
import { canBookEvent, eventViewer, showEvent, standingsIn } from "./access.js"
import { findOverlaps } from "./availability.js"
import { byStaff, logEvent, logSeries, send, type Draft } from "./change.js"
import { checkData, keptData, type Config } from "./config.js"
import { engineOf, membersAmong, orgOf, requireActor, type Context, type Engine } from "./engine.js"
import { forbid, refuseInput } from "./errors.js"
import { withSettings } from "./eventTypes.js"
import type { Parsed } from "./inputs.js"
import { readDirectory, type Directory, type LoadedEvent } from "./load.js"
import { minute } from "./localTime.js"
import { makeChange } from "./makeChange.js"
import { aboutEvent, aboutSeries } from "./messages.js"
import { addEvent, emptyEvent, eventRow, type NewEvent } from "./newEvent.js"
import { refuse } from "./notice.js"
import { readNumbers } from "./numbers.js"
import type { Overlap, ScheduledEvent, Viewer } from "./records.js"
import { canManage, refuseOrgOfOthers, requireMembers, runHook } from "./rules.js"
import { addSeries, newSeries, overlapsAmong, planSeries } from "./series.js"
import { readStart } from "./seriesStart.js"
import { overlapsOfResources } from "./settleResources.js"
import { setTimer } from "./timers.js"
import { toEvent, toHost, toSeries } from "./views.js"

type Wanted = {
  fields: NewEvent
  hostIds: string[]
  resourceIds: readonly string[]
  resourcesByDate?: Parsed<"createEvent">["resourcesByDate"]
  directory: Directory
  /** What it's the first date of, when it repeats. */
  repeats: ReturnType<typeof planSeries> | null
}

/** Works out what someone wants to put on the calendar. */
async function prepare(engine: Engine, input: Parsed<"createEvent">, actor: Actor | null): Promise<Wanted> {
  const { config, now } = engine
  const { durationMinutes: usual, ...defaults } = config.eventSettings
  const { title, description, hosts, startTime, durationMinutes = usual, timeZone, metadata, orgId, ...others } = input
  const {
    recurrence,
    excludedDates = [],
    bookedAsWhole = false,
    resourceIds = [],
    resourcesByDate,
    allowConflicts: _,
    ...typed
  } = others
  const hostIds =
    hosts?.map(({ userId }) => userId) ?? (actor ? [actor.userId] : refuseInput("Name who hosts it.", ["hosts"]))
  // Whether the hosts are members is asked later, and looked up together with who they are.
  const [directory] = await Promise.all([
    readDirectory(engine, [...hostIds, actor?.userId ?? null]),
    membersAmong(engine, hostIds, orgId ?? orgOf(actor))
  ])
  const zone = timeZone ?? directory.schedules.get(hostIds[0] ?? "")?.timeZone ?? "UTC"
  const start = readStart(startTime, zone)
  if (start <= now) {
    refuse({ code: "CLOSED", message: "That time has passed. Pick one that's still ahead." })
  }
  if (bookedAsWhole && recurrence === undefined) {
    refuseInput("Only something that repeats can be booked as a whole.", ["bookedAsWhole"])
  }
  if (excludedDates.length > 0 && recurrence === undefined) {
    refuseInput("Only something that repeats can leave out dates.", ["excludedDates"])
  }
  if (resourcesByDate && recurrence === undefined) {
    refuseInput("Only something that repeats has other dates. Use `resourceIds`.", ["resourcesByDate"])
  }
  const settings = withSettings(defaults, typed)
  const shared = {
    orgId: orgId ?? orgOf(actor),
    eventTypeId: null,
    title,
    description: description ?? null,
    startTime: start,
    timeZone: zone,
    metadata: keptData(config.options.metadata?.event, metadata, "metadata"),
    createdBy: actor?.userId ?? null
  }
  return {
    hostIds,
    resourceIds,
    resourcesByDate,
    directory,
    fields: { ...shared, settings, endTime: new Date(start.getTime() + durationMinutes * minute) },
    repeats:
      recurrence === undefined
        ? null
        : planSeries(engine, {
            ...shared,
            settings: { ...settings, durationMinutes },
            recurrence,
            excludedDates: excludedDates.length > 0 ? excludedDates : null,
            bookedAsWhole
          })
  }
}

/** Whether someone can put something on the calendar. It has no `id` yet when the app's rule is asked. */
async function canMake(engine: Engine, { fields, hostIds, resourceIds, directory, repeats }: Wanted): Promise<boolean> {
  if (repeats) {
    const series = toSeries(newSeries(engine, repeats.series, { hostIds, resourceIds }), directory)
    return canManage(engine, { series: { ...series, id: null } }, hostIds)
  }
  const record = toEvent(emptyEvent(engine, eventRow(engine, fields), [], { resourceIds }), directory)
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
    metadata: config.options.metadata?.event ? {} : null,
    createdBy: actor.userId
  }
  const directory: Directory = { users: new Map(), schedules: new Map() }
  return canMake(engine, { fields, hostIds: [actor.userId], resourceIds: [], directory, repeats: null })
}

/** Puts one event or a whole series on the calendar. Returns all of its dates. */
async function addWanted(
  draft: Draft,
  { fields, hostIds, resourceIds, resourcesByDate, directory, repeats }: Wanted
): Promise<LoadedEvent[]> {
  if (repeats) {
    const { loaded, dates } = await addSeries(draft, repeats, { hostIds, resourceIds, resourcesByDate })
    logSeries(draft, loaded.series, "created")
    send(draft, "series.created", aboutSeries(loaded, dates, directory))
    return dates
  }
  const loaded = addEvent(draft, fields, { hostIds, resourceIds })
  logEvent(draft, loaded.event, "created")
  setTimer(draft, loaded)
  send(draft, "event.created", aboutEvent(draft.engine, loaded, directory, []))
  return [loaded]
}

export async function createEvent(
  config: Config,
  context: Context,
  asked: Parsed<"createEvent">
): Promise<{ event: ScheduledEvent; seriesId: string | null; viewer: Viewer; overlaps: Overlap[] }> {
  const engine = engineOf(config, context)
  const actor = engine.trusted ? null : requireActor(engine)
  refuseOrgOfOthers(engine, asked)
  const metadata = await checkData(config.options.metadata?.event, asked.metadata, "metadata")
  const checked = { ...asked, metadata: metadata ?? undefined }
  if (!(await canMake(engine, await prepare(engine, checked, actor)))) {
    forbid("You can't make this event.")
  }
  const input = await runHook(engine, "createEvent", checked, config.inputs.createEvent)
  const wanted = await prepare(engine, input, actor)
  const { hostIds, directory } = wanted
  const { orgId } = wanted.fields
  await requireMembers(engine, hostIds, orgId)
  return makeChange(
    engine,
    async (draft) => {
      await readNumbers(draft, hostIds)
      const dates = await addWanted(draft, wanted)
      const taken = await overlapsOfResources(draft, input.allowConflicts)
      const placings = dates.map(({ event }) => ({
        event,
        time: { start: event.startTime.getTime(), end: event.endTime.getTime() }
      }))
      const overlaps = await findOverlaps(engine, placings, hostIds, { draft })
      const loaded = dates[0]!
      const [standing] = await standingsIn(engine, [loaded], directory)
      const opened = { loaded, directory, standing: standing! }
      const viewer = eventViewer(engine, { ...opened, canBook: await canBookEvent(engine, opened) })
      return {
        event: showEvent(loaded, directory, opened.standing),
        seriesId: loaded.event.seriesId,
        viewer,
        overlaps: [...overlaps, ...overlapsAmong(dates), ...taken]
      }
    },
    byStaff(engine)
  )
}
