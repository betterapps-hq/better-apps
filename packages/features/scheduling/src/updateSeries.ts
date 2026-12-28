import { findOverlaps } from "./availability.js"
import {
  changeForEveryone,
  changePlace,
  changeSeries,
  logEvent,
  logSeries,
  placeEvent,
  send,
  type Draft
} from "./change.js"
import { changesIn, isSame } from "./changesIn.js"
import { checkData, keptData, toJson, withoutUndefined, type Config } from "./config.js"
import { engineOf, findIn, membersAmong, requireActor, unique, type Context, type Engine } from "./engine.js"
import { forbid, refuseInput } from "./errors.js"
import { setResources, setSeriesResources } from "./eventResources.js"
import { withSettings } from "./eventTypes.js"
import type { Parsed } from "./inputs.js"
import { hostsIn, isMovedAlone, partOfIt, readDirectory, type HostedEvent, type LoadedEvent } from "./load.js"
import { addDays, asPicked, dateAt, daysAfter, localTimeAt, minute, momentOfLocal } from "./localTime.js"
import { isWaitingForTime, refuse, refuseSeriesSettings } from "./notice.js"
import { readNumbers } from "./numbers.js"
import { addHost, clearRequest, giveTurnsFor, hostIds, occupyHosts, takeOffHosts, takeTurnsBack } from "./places.js"
import type { Overlap } from "./records.js"
import type { Planned } from "./recurrence.js"
import { readPicked, type PickedFor } from "./resourcesByDate.js"
import { canManage, requireMembers } from "./rules.js"
import {
  attendeeModel,
  seriesHostModel,
  type AttendeeRow,
  type EventRow,
  type EventSettings,
  type SeriesRow
} from "./schema.js"
import { addDates, addSeriesHosts, horizonOf, overlapsAmong, readLastPosition } from "./series.js"
import type { OpenSeries, ShownSeries } from "./seriesAccess.js"
import {
  changeOpened,
  endDates,
  isOn,
  newReach,
  readReached,
  tellCancelled,
  tellExtended,
  type Reached
} from "./seriesDates.js"
import { reachPeople, type Reach } from "./seriesPeople.js"
import { readStart } from "./seriesStart.js"
import { endPlan, movePlan, plannedFrom, type Plan } from "./seriesTimes.js"
import { overlapsOfResources } from "./settleResources.js"
import { setSeriesTimer, settleSeries } from "./settleSeries.js"
import { setTimer } from "./timers.js"
import { toEndedBy, toHost, toSeries } from "./views.js"

/** What a series and its dates both have, by name. */
type Fields = Pick<EventRow, "title" | "description" | "timeZone" | "metadata"> & EventSettings

const fieldsOf = ({ title, description, timeZone, metadata, settings }: EventRow | SeriesRow): Fields => ({
  ...settings,
  title,
  description,
  timeZone,
  metadata
})

/** How the dates of a series move together, from some moment on: by how many days, and to which time of day. */
type Shift = { from: Date; start: Date; days: number; time: string; timeZone: string }

/** What someone wants of a series, worked out for the series itself. */
type Wanted = {
  before: Fields
  after: Fields
  /** The fields they sent. */
  names: readonly (keyof Fields)[]
  shift: Shift | null
  /** The new length and the one before it, in milliseconds. */
  length: { before: number; after: number } | null
  hosts: { before: readonly string[]; after: readonly string[] } | null
  resources: { before: readonly string[]; after: readonly string[] } | null
  /** What someone picked for one date. */
  pickedFor: (date: HostedEvent) => readonly string[] | undefined
  reason: string | null
}

/** What a change to a series does to one of its dates. */
type DateChange = {
  date: HostedEvent
  /** What's new for the people in it, by the names that the series has for it. */
  changed: string[]
  previous: Pick<EventRow, "startTime" | "endTime">
  /** What it used before, or `null` when that stays. */
  previousResourceIds: string[] | null
  isMoved: boolean
  added: string[]
  removed: string[]
  /** Until when the time of its hosts is held, while it's a request. */
  heldUntil: Date | null
  /** Whether people on its waitlist can have to hear about this. */
  isWaitedFor: boolean
}

const lengthOf = ({ startTime, endTime }: Pick<EventRow, "startTime" | "endTime">) =>
  endTime.getTime() - startTime.getTime()

const isSamePeople = (one: readonly string[], other: readonly string[]) => isSame([...one].sort(), [...other].sort())

/** The day that the rule gave a date, by the calendar of where it is. */
const plannedDay = ({ originalStartTime, startTime, timeZone, changedAlone }: EventRow, series: SeriesRow) =>
  dateAt((originalStartTime ?? startTime).getTime(), changedAlone.includes("timeZone") ? series.timeZone : timeZone)

/**
 * Works out how far a series moves, by the new start of the first date that isn't moved alone. `null` when it stays.
 */
function readShift(
  { now }: Engine,
  series: SeriesRow,
  { dates, from }: Reached,
  { startTime, timeZone = series.timeZone }: Pick<Parsed<"updateSeries">, "startTime" | "timeZone">
): Shift | null {
  if (startTime === undefined && timeZone === series.timeZone) {
    return null
  }
  const first = dates.find((date) => isOn(date) && !isMovedAlone(date.event))?.event
  const next = first ? { date: plannedDay(first, series), startTime: first.startTime } : plannedFrom(series, from)
  if (!next) {
    return startTime === undefined
      ? null
      : refuse({ code: "CONFLICT", message: "Each date that's ahead has a time of its own. Move them one by one." })
  }
  const start = startTime === undefined ? next.startTime : readStart(startTime, timeZone)
  if (start <= now) {
    refuse({ code: "CLOSED", message: "That time has passed. Pick one that's still ahead." })
  }
  const [day = "", time = ""] = localTimeAt(start, timeZone).split("T")
  return { from, start, days: daysAfter(day, next.date), time, timeZone }
}

/** Whether a date moves with the rule. One that was planned before the rule starts over was only moved to after it. */
const isShifted = ({ event }: Pick<HostedEvent, "event">, { from }: Shift): boolean =>
  !isMovedAlone(event) || (event.originalStartTime ?? event.startTime) >= from

/** Changes one date along with its series, apart from what someone changed on that date alone. */
function changeDate(draft: Draft, series: SeriesRow, date: HostedEvent, wanted: Wanted): DateChange {
  const { event } = date
  const { before, after, names, shift, length, hosts, resources, pickedFor, reason } = wanted
  const isItsOwn = (name: string, isDifferent: boolean) => event.changedAlone.includes(name) && isDifferent
  const current = fieldsOf(event)
  const isWithRule = shift !== null && isShifted(date, shift)
  // A date that moves gets its time by the clock of the series, which can be another one than when it was planned.
  const wantedNames = isWithRule ? unique([...names, "timeZone" as const]) : names
  const taken = wantedNames.filter((name) => !isItsOwn(name, !isSame(current[name], before[name])))
  const { title, description, timeZone, metadata, ...settings }: Fields = {
    ...current,
    ...Object.fromEntries(taken.map((name) => [name, after[name]]))
  }

  const previous = { startTime: event.startTime, endTime: event.endTime }
  const hadWaitlist = event.settings.waitlist !== null
  // Whoever booked it picks its next time.
  const isWaiting = isWaitingForTime(date)
  const day = plannedDay(event, series)
  const planned =
    shift && isWithRule
      ? asPicked(
          momentOfLocal(`${addDays(day, shift.days)}T${shift.time}`, shift.timeZone),
          shift.start,
          shift.timeZone
        )
      : event.originalStartTime
  const startTime = isMovedAlone(event) || isWaiting ? event.startTime : (planned ?? event.startTime)
  const isOwnLength = isWaiting || (length !== null && isItsOwn("endTime", lengthOf(event) !== length.before))
  const lasts = length === null || isOwnLength ? lengthOf(event) : length.after
  const isLonger = lasts !== lengthOf(event)
  const isLater = startTime.getTime() !== event.startTime.getTime()

  const now = hostIds(date)
  const isSwapped = hosts !== null && !isItsOwn("hosts", !isSamePeople(now, hosts.before))
  const added = isSwapped ? hosts.after.filter((userId) => !now.includes(userId)) : []
  const removed = isSwapped ? now.filter((userId) => !hosts.after.includes(userId)) : []
  const picked = pickedFor(date)
  const isAlong = resources !== null && !isItsOwn("resourceIds", !isSame(date.resourceIds, resources.before))
  const resourceIds = picked ?? (isAlong ? resources.after : date.resourceIds)
  const previousResourceIds = isSame(date.resourceIds, resourceIds) ? null : date.resourceIds
  const changed = [
    ...taken.filter((name) => !isSame(current[name], after[name])),
    ...(previousResourceIds ? ["resourceIds"] : []),
    ...(isLater ? ["startTime"] : []),
    ...(isLonger ? ["durationMinutes"] : []),
    ...(added.length + removed.length > 0 ? ["hosts"] : [])
  ]
  const shared: string[] = [
    ...taken,
    ...(length === null || isOwnLength ? [] : ["endTime"]),
    ...(isSwapped ? ["hosts"] : []),
    ...(isAlong ? ["resourceIds"] : [])
  ]
  const alone = event.changedAlone.filter((name) => !shared.includes(name))
  const update = {
    title,
    description,
    timeZone,
    metadata,
    // It can have one of its own `opensAt` and `closesAt`, and the other one still has to fit.
    settings: withSettings<EventSettings>(settings, {}),
    startTime,
    endTime: new Date(startTime.getTime() + lasts),
    originalStartTime: planned,
    changedAlone: picked ? unique([...alone, "resourceIds"]) : alone
  }
  const isMoved = isLater || isLonger
  if (changed.length > 0 || changesIn(event, update).length > 0) {
    const why = changed.length > 0 && isOn(date) ? { reason } : {}
    placeEvent(draft, date, { ...update, ...why }, { isPartOfMany: true })
    if (previousResourceIds) {
      setResources(draft, date, resourceIds)
    }
    logEvent(draft, event, isMoved ? "rescheduled" : "updated")
    setTimer(draft, { event, series: { series } })
  }
  const heldUntil = isMoved ? null : (date.hosts[0]?.answerBy ?? null)
  // With more seats there's room for whoever is next, and at another time its waitlist can close.
  const isWaitedFor =
    hadWaitlist && isOn(date) && ["capacity", "waitlist", "startTime"].some((name) => changed.includes(name))
  return { date, changed, previous, previousResourceIds, isMoved, added, removed, heldUntil, isWaitedFor }
}

/** Takes the hosts of a date that moved along. They agreed to the time by picking it, so nobody waits for them. */
function moveHosts(draft: Draft, date: HostedEvent): void {
  if (isOn(date)) {
    clearRequest(draft, date)
    for (const host of date.hosts.filter(({ answerBy }) => answerBy !== null)) {
      changePlace(draft, host, { answerBy: null })
    }
  }
  occupyHosts(draft, date)
}

/** Takes hosts off the dates of a series, sets the time of those who stay, and adds the new ones. */
async function changeHosts(draft: Draft, changes: readonly DateChange[]): Promise<void> {
  const { engine } = draft
  const joining = changes.filter(({ added }) => added.length > 0)
  const joiners = unique(joining.flatMap(({ added }) => added))
  const moved = changes.filter(({ isMoved }) => isMoved)
  const placed = [...joiners, ...moved.flatMap(({ date }) => hostIds(date))]
  await readNumbers(
    draft,
    placed.filter((userId) => !draft.numbers.has(userId))
  )
  const earlier = await findIn<AttendeeRow>(
    engine.db,
    attendeeModel,
    "eventId",
    joining.map(({ date }) => date.event.id),
    [
      { field: "role", value: "host" },
      { field: "userId", operator: "in", value: joiners }
    ]
  )
  const leaving = changes.filter(({ removed }) => removed.length > 0)
  leaving.forEach(({ date, removed }) => takeOffHosts(draft, date, removed))
  moved.forEach(({ date }) => moveHosts(draft, date))
  for (const { date, added, heldUntil: answerBy } of joining) {
    const rows = added.map((userId) => {
      const own = earlier.find((row) => row.eventId === date.event.id && row.userId === userId)
      return addHost(draft, date.event, userId, { earlier: own, answerBy })
    })
    date.hosts = hostsIn([...date.hosts, ...rows])
  }
  const [given, back] = [joining, leaving].map((some) => some.map(({ date }) => date).filter(isOn))
  if (given && given.length > 0) {
    await giveTurnsFor(draft, given, joiners)
  }
  if (back && back.length > 0) {
    takeTurnsBack(draft, back, unique(leaving.flatMap(({ removed }) => removed)))
  }
}

/** Puts hosts on the list of a series. Whoever adds one has to manage it with everyone who's on it then. */
async function setSeriesHosts(
  draft: Draft,
  { loaded, directory }: OpenSeries,
  { before, after }: NonNullable<Wanted["hosts"]>
): Promise<void> {
  const { engine } = draft
  const { series } = loaded
  const added = after.filter((userId) => !before.includes(userId))
  const removed = before.filter((userId) => !after.includes(userId))
  loaded.hostIds = [...before.filter((userId) => !removed.includes(userId)), ...added]
  if (added.length > 0 && !(await canManage(engine, { series: toSeries(loaded, directory) }, loaded.hostIds))) {
    requireActor(engine)
    forbid("You can't give this series to those hosts.")
  }
  addSeriesHosts(draft, series.id, added)
  if (removed.length > 0) {
    draft.first.push({
      type: "deleteMany",
      model: seriesHostModel,
      where: [
        { field: "seriesId", value: series.id },
        { field: "userId", operator: "in", value: removed }
      ]
    })
  }
}

/** Adds dates to a series that goes on for longer. A host who left the organization doesn't get them. */
async function addMore(
  draft: Draft,
  opened: OpenSeries,
  planned: readonly Planned[],
  pickedFor: PickedFor
): Promise<LoadedEvent[]> {
  if (planned.length === 0) {
    return []
  }
  const { engine } = draft
  const { loaded } = opened
  const members = await membersAmong(engine, loaded.hostIds, loaded.series.orgId)
  const ids = loaded.hostIds.filter((userId) => members.has(userId))
  await readNumbers(
    draft,
    ids.filter((userId) => !draft.numbers.has(userId))
  )
  const lastPosition = await readLastPosition(engine, loaded.series.id)
  const dates = addDates(draft, loaded, planned, { hostIds: ids, lastPosition, pickedFor })
  dates.forEach(({ event }) => draft.redated.add(event))
  return dates
}

/** What the hosts of a series have on at the new times of its dates, and on dates they're new to. */
async function overlapsOf(
  draft: Draft,
  changes: readonly DateChange[],
  { added, ended }: { added: readonly LoadedEvent[]; ended: readonly HostedEvent[] }
): Promise<Overlap[]> {
  const placed = [
    ...changes
      // One that a host is taken off isn't new to anyone, but what's on the calendar still has them in it.
      .filter(({ date, isMoved, added: some, removed }) => isOn(date) && (isMoved || some.length + removed.length > 0))
      .map(({ date, previous, isMoved, added: newHostIds }) => ({
        ...date,
        own: { id: date.event.id, ...previous, newHostIds },
        userIds: isMoved ? hostIds(date) : newHostIds
      })),
    ...added.map((date) => ({ ...date, own: null, userIds: hostIds(date) }))
  ]
  if (placed.length === 0) {
    return []
  }
  const placings = placed.map(({ event, userIds }) => ({
    event,
    time: { start: event.startTime.getTime(), end: event.endTime.getTime() },
    userIds
  }))
  const userIds = unique(placed.flatMap((one) => one.userIds))
  // The calendar of whoever hosted a date can still have it at its old time, which isn't in the way.
  const own = [...placed.flatMap((one) => one.own ?? []), ...ended.map(({ event }) => event)]
  return [...(await findOverlaps(draft.engine, placings, userIds, { leaveOut: own, draft })), ...overlapsAmong(placed)]
}

const planOf = ({ recurrence, startTime, timeZone, excludedDates, plannedUntil }: SeriesRow): Plan => ({
  recurrence,
  startTime,
  timeZone,
  excludedDates,
  plannedUntil
})

/** Changes all of a series, or its dates from one on. What someone changed on one date alone stays. */
export async function updateSeries(
  config: Config,
  context: Context,
  asked: Parsed<"updateSeries">
): Promise<ShownSeries & { overlaps: Overlap[] }> {
  const engine = engineOf(config, context)
  const { now, actor } = engine
  const work = async (draft: Draft, opened: OpenSeries, input: Parsed<"updateSeries">) => {
    const { loaded } = opened
    const { series } = loaded
    const { seriesId: _, fromEventId, reason = null, recurrence, startTime, durationMinutes, hosts, ...rest } = input
    const { resourceIds, resourcesByDate, allowConflicts, ...fields } = rest
    const { title, description, timeZone, metadata, ...typed } = fields
    if (recurrence !== undefined && series.eventTypeId !== null) {
      refuseInput("Whoever booked these dates said how many there are. They can book more, or cancel some.", [
        "recurrence"
      ])
    }
    if (series.bookedAsWhole && fromEventId !== undefined) {
      refuseSeriesSettings(input)
    }
    // Most dates have the hosts of the series, so their numbers are read along with those.
    const isTimed = [startTime, timeZone, durationMinutes].some((value) => value !== undefined)
    const [reached] = await Promise.all([
      readReached(engine, series, fromEventId),
      readNumbers(draft, isTimed ? loaded.hostIds : [])
    ])
    const { dates, ahead } = reached
    if (dates.length === 0 && recurrence === undefined) {
      refuse({ code: "CLOSED", message: "Every date of this has started, so it can't be changed." })
    }

    const settings = withSettings(series.settings, { ...typed, durationMinutes })
    const row = withoutUndefined({
      title,
      description,
      timeZone,
      metadata: metadata === undefined ? undefined : keptData(config.options.metadata?.event, metadata, "metadata")
    })
    const before = fieldsOf(series)
    const shift = readShift(engine, series, reached, { startTime, timeZone })
    const lasted = series.settings.durationMinutes
    const wanted: Omit<Wanted, "pickedFor"> = {
      before,
      after: { ...before, ...settings, ...row },
      names: Object.keys(withoutUndefined({ ...row, ...typed })) as (keyof Fields)[],
      shift,
      length:
        durationMinutes === undefined ? null : { before: lasted * minute, after: settings.durationMinutes * minute },
      hosts: hosts ? { before: loaded.hostIds, after: hosts.map(({ userId }) => userId) } : null,
      resources: resourceIds ? { before: loaded.resourceIds, after: resourceIds } : null,
      reason
    }

    const current = planOf(series)
    const isShift = shift && (shift.days !== 0 || shift.time !== series.startTime.slice(11) || timeZone !== undefined)
    const moved = isShift ? movePlan(current, shift) : { ...current, timeZone: timeZone ?? series.timeZone }
    const ending =
      recurrence === undefined
        ? null
        : endPlan(moved, recurrence, {
            known: [current, moved],
            now,
            horizon: horizonOf(engine, moved.timeZone),
            most: config.limits.datesPerSeries
          })
    const plan = ending?.plan ?? moved
    const { last = null, added: planned = [] } = ending ?? {}
    /** The day the rule gives a date once it has moved, which says whether it's past the new end. */
    const dayOf = (date: HostedEvent) =>
      addDays(plannedDay(date.event, series), shift && dates.includes(date) && isShifted(date, shift) ? shift.days : 0)
    const past = last === null ? [] : ahead.filter((date) => dayOf(date) > last)
    const waiting = past.filter(isWaitingForTime)
    const ended = past.filter((date) => isOn(date) || waiting.includes(date))

    const kept = dates.filter((date) => !ended.includes(date))
    const pickedFor = await readPicked(draft, resourcesByDate, {
      orgId: series.orgId,
      days: [...kept.map(dayOf), ...planned.map(({ date }) => date)]
    })
    const changes = kept.map((date) =>
      changeDate(draft, series, date, { ...wanted, pickedFor: (one) => pickedFor(dayOf(one)) })
    )
    const joiners = unique([
      ...(wanted.hosts?.after.filter((userId) => !loaded.hostIds.includes(userId)) ?? []),
      ...changes.flatMap(({ added }) => added)
    ])
    const leavers = unique([
      ...(wanted.hosts ? loaded.hostIds.filter((userId) => !wanted.hosts?.after.includes(userId)) : []),
      ...changes.flatMap(({ removed }) => removed)
    ])
    const names = unique<string>([
      ...changesIn(
        { ...before, ...current, durationMinutes: lasted, resourceIds: loaded.resourceIds },
        {
          ...wanted.after,
          ...plan,
          durationMinutes: settings.durationMinutes,
          resourceIds: resourceIds ?? loaded.resourceIds
        }
      ).filter((name) => name !== "plannedUntil"),
      ...changes.filter(({ date }) => isOn(date)).flatMap(({ changed }) => changed),
      ...(joiners.length + leavers.length > 0 ? ["hosts"] : [])
    ])
    if (names.length + ended.length + planned.length + draft.updated.size === 0) {
      return { overlaps: [] }
    }

    if (wanted.hosts) {
      await requireMembers(engine, joiners, series.orgId)
      const everyone = [...loaded.hostIds, ...joiners, ...leavers, actor?.userId ?? null]
      opened.directory = await readDirectory(engine, everyone)
    }
    changeSeries(draft, series, { ...row, settings, ...plan })
    logSeries(draft, series, "updated")
    if (wanted.hosts) {
      await setSeriesHosts(draft, opened, wanted.hosts)
    }
    if (wanted.resources) {
      await setSeriesResources(draft, loaded, wanted.resources.after)
    }
    await changeHosts(draft, changes)
    endDates(draft, ended, reason)
    const more = await addMore(draft, opened, planned, pickedFor)
    const taken = await overlapsOfResources(draft, allowConflicts)
    await settleSeries(draft)
    setSeriesTimer(draft, series)
    const waitedFor = changes.filter(({ isWaitedFor }) => isWaitedFor).map(({ date }) => date.event.id)
    if (series.bookedAsWhole) {
      draft.waitedFor.series.set(series.id, loaded)
    } else if (waitedFor.length > 0) {
      send(draft, "waitlist.continue", { eventIds: waitedFor }, { isInternal: true })
    }

    const { directory } = opened
    const told = changes.filter(({ date, changed }) => isOn(date) && changed.length > 0)
    // Another end is about everyone who comes to what's left of it.
    const isEndChanged = plan.recurrence !== moved.recurrence
    const about = isEndChanged ? ahead.filter(isOn) : told.map(({ date }) => date)
    const later = told.filter(({ isMoved }) => isMoved)
    const reach: Reach = {
      ...newReach(draft, series, reason),
      moved: changes.filter(({ isMoved }) => isMoved).map(({ date }) => date.event.id)
    }
    if (names.length > 0) {
      const changeOf = new Map(told.map((change) => [change.date.event.id, change]))
      reach.messages.push({
        type: "series.updated",
        eventIds: about.map(({ event }) => event.id),
        data: toJson({
          series: toSeries(loaded, directory),
          people: [],
          events: about.map(({ event: { id, startTime: start, endTime }, resourceIds: uses }) => ({
            id,
            startTime: start,
            endTime,
            changed: changeOf.get(id)?.changed ?? [],
            resourceIds: uses,
            previousResourceIds: changeOf.get(id)?.previousResourceIds ?? null
          })),
          changed: names,
          reason,
          previousLocation: names.includes("location") ? before.location : null,
          previousResourceIds: names.includes("resourceIds") ? (wanted.resources?.before ?? null) : null,
          addedHosts: joiners.map((userId) => toHost(directory, userId)),
          removedHosts: leavers.map((userId) => toHost(directory, userId))
        })
      })
    }
    if (later.length > 0) {
      reach.messages.push({
        type: "series.rescheduled",
        eventIds: later.map(({ date }) => date.event.id),
        data: toJson({
          series: toSeries(loaded, directory),
          people: [],
          events: later.map(({ date: { event }, previous }) => ({
            id: event.id,
            startTime: event.startTime,
            endTime: event.endTime,
            previousStartTime: previous.startTime,
            previousEndTime: previous.endTime
          })),
          reason,
          rescheduledBy: toEndedBy(directory, null, draft.by.changedBy, draft.by.userId)
        })
      })
    }
    for (const { date } of told.filter(({ isMoved }) => !isMoved)) {
      changeForEveryone(draft, date.event.id, {
        where: [{ field: "status", operator: "in", value: partOfIt }],
        except: [],
        update: { updatedAt: now }
      })
    }
    await reachPeople(draft, reach, loaded, ahead)
    if (ended.length > 0) {
      const isOver = more.length === 0 && !ahead.some(isOn)
      await tellCancelled(draft, { loaded, directory, reason }, ended, { waiting, isOver })
    }
    await tellExtended(draft, { loaded, directory }, more)
    return { overlaps: [...(await overlapsOf(draft, changes, { added: more, ended })), ...taken] }
  }
  const check = async (input: typeof asked) => {
    const metadata =
      input.metadata === undefined ? null : await checkData(config.options.metadata?.event, input.metadata, "metadata")
    return { ...input, metadata: metadata ?? undefined }
  }
  return changeOpened(engine, "updateSeries", asked, config.inputs.updateSeries, work, check)
}
