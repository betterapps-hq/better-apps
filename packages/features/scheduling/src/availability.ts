import type { KnownDays, UsesResources } from "./change.js"
import { findIn, groupsOf, isPresent, readSchedulesOf, unique, type Engine } from "./engine.js"
import { byTurn, everyoneIn, type Team } from "./hosting.js"
import { openRanges, originOf, slotStarts } from "./hours.js"
import { longestBreak, longestEvent } from "./limits.js"
import { hasRunOut } from "./load.js"
import { addDays, dateAt, dayLength, minute, startOfDay } from "./localTime.js"
import type { Refusal } from "./notice.js"
import { intersect, isClear, merge, overlaps, subtract, type Range } from "./ranges.js"
import type { Overlap } from "./records.js"
import {
  inTheWayOf,
  readResources,
  takenBy,
  type InTheWay,
  type KnownResources,
  type ResourceDays
} from "./resourceDays.js"
import {
  attendeeModel,
  eventModel,
  eventTypeModel,
  scheduleModel,
  type AttendeeRow,
  type EventRow,
  type EventSettings,
  type ScheduleRow
} from "./schema.js"

/** A host's hours: the schedule they're booked by, and their default one, whose days off and total count too. */
export type HostSchedules = { schedule: ScheduleRow | null; defaultSchedule: ScheduleRow | null }

const busyFields = [
  "id",
  "userId",
  "eventId",
  "eventTypeId",
  "role",
  "startTime",
  "answerBy",
  "busyFrom",
  "busyTo"
] as const
type BusyRow = Pick<AttendeeRow, (typeof busyFields)[number]>

/** What a host has on around some time. */
export type HostDays = {
  /** Events they host or said yes to. */
  rows: BusyRow[]
  /** What the app says they're busy with. */
  outside: Range[]
  /** All of it, in as few ranges as possible. */
  busy: Range[]
}

/** Someone who'd host, with all it takes to say when they can, and whose turn it is. */
export type Host = HostSchedules &
  HostDays & {
    userId: string
    /** Whether they're still in the organization. */
    isMember: boolean
    lastTurnAt: Date | null
  }

/** What has to be free for an event besides its hosts: the location it's at, and what it uses, such as a room. */
export type Places = {
  /** When all of it is open around some time, or `null` when that's always. The ranges can start before it. */
  openIn: (asked: Range) => Range[] | null
  /** When something else has any of it on, in as few ranges as possible. */
  taken: readonly Range[]
  /** Which of its resources aren't free at a time. */
  inTheWay: (time: Range) => InTheWay[]
}

/** What decides when something can be booked. An event has its own copy of the settings. */
export type Bookable = {
  eventTypeId: string | null
  settings: Omit<EventSettings, "location" | "waitlist">
  durationMinutes: number
  places: Places
}

export type Asking = {
  now: Date
  /** Hosts and managers aren't held to when booking is open, or how far ahead. */
  isStaff: boolean
}

/** The schedules that some hosts are booked by, by user id. One names a schedule, or it's their default. */
export async function readSchedules(
  engine: Engine,
  userIds: readonly string[]
): Promise<(host: { userId: string; scheduleId: string | null }) => HostSchedules> {
  const all = await readSchedulesOf(engine, userIds)
  return ({ userId, scheduleId }) => {
    const rows = all.get(userId) ?? []
    const defaultSchedule = rows.find(({ defaultKey }) => defaultKey === userId) ?? null
    return {
      defaultSchedule,
      schedule: scheduleId === null ? defaultSchedule : (rows.find(({ id }) => id === scheduleId) ?? defaultSchedule)
    }
  }
}

/**
 * A location by its hours, with some resources. What's asked for a second time is remembered, since every host of a team
 * asks the same.
 */
export function placesOf(location: readonly ScheduleRow[], resources: readonly ResourceDays[] = []): Places {
  const schedules = new Map(
    [...location, ...resources.map(({ schedule }) => schedule).filter(isPresent)].map((schedule) => [
      schedule.id,
      { schedule, defaultSchedule: null, hours: null }
    ])
  )
  const [first, ...others] = schedules.values()
  const known = new Map<string, Range[]>()
  return {
    taken: takenBy(resources.flatMap(({ uses }) => uses)),
    inTheWay: (time) => resources.map((one) => inTheWayOf(one, time)).filter(isPresent),
    openIn({ start, end }) {
      if (!first) {
        return null
      }
      const key = `${start} ${end}`
      const before = known.get(key)
      if (before) {
        return before
      }
      // Hours that go on day and night are looked back at from a day earlier than a host's. So whatever the time zones
      // are, slots count from where the host's hours start, and don't depend on which days someone asks about.
      const asked = { start: start - dayLength, end }
      const open = others.reduce((ranges, one) => intersect(ranges, openRanges(one, asked)), openRanges(first, asked))
      known.set(key, open)
      return open
    }
  }
}

/** Nowhere in particular, for something that a host puts there whatever is in the way. */
export const anywhere = placesOf([])

/** Where something is: a location, by the id of its schedule, and what it uses. */
export type Whereabouts = { orgId: string; scheduleId: string | null; resourceIds: readonly string[] }

/** Reads when the locations and the resources of several things are free. A change passes the ones it `known`s. */
export async function readPlaces(
  engine: Engine,
  all: readonly Whereabouts[],
  time: Range,
  known?: KnownResources
): Promise<(one: Whereabouts) => Places> {
  const [schedules, resources] = await Promise.all([
    findIn<ScheduleRow>(engine.db, scheduleModel, "id", all.map(({ scheduleId }) => scheduleId).filter(isPresent)),
    readResources(
      engine,
      all.flatMap(({ resourceIds }) => resourceIds),
      { orgIds: unique(all.map(({ orgId }) => orgId)), time, known }
    )
  ])
  return ({ scheduleId, resourceIds }) =>
    placesOf(
      schedules.filter(({ id }) => id === scheduleId),
      resourceIds.map((id) => resources.get(id)).filter(isPresent)
    )
}

/**
 * The same for an event that moves with what it uses. Its location is the one that its event type has now, which is also
 * how its hosts' hours count.
 */
export async function readPlacesOf(
  engine: Engine,
  { event, resourceIds }: UsesResources,
  time: Range,
  {
    isAlone,
    known
  }: {
    /** Whether nobody stays behind, so it's free at the time it had. */
    isAlone: boolean
    known?: KnownResources
  }
): Promise<Places> {
  const { id: eventId, orgId, eventTypeId } = event
  const [schedules, resources] = await Promise.all([
    eventTypeId === null
      ? []
      : engine.db.findMany<ScheduleRow>({
          model: scheduleModel,
          where: [{ from: eventTypeModel, field: "scheduleId", matches: [{ field: "id", value: eventTypeId }] }]
        }),
    readResources(engine, resourceIds, { orgIds: [orgId], time, known })
  ])
  const own = resourceIds.map((id) => resources.get(id)).filter(isPresent)
  return placesOf(
    schedules,
    isAlone ? own.map((one) => ({ ...one, uses: one.uses.filter((use) => use.eventId !== eventId) })) : own
  )
}

/** A daily limit counts the whole day in the host's own zone, which can start this long before the time asked about. */
const margin = 2 * dayLength

async function readBusyTimes({ config }: Engine, userIds: readonly string[], window: Range) {
  const { getBusyTimes } = config.options
  const times = getBusyTimes
    ? await getBusyTimes({ userIds, from: new Date(window.start), to: new Date(window.end) })
    : []
  return times
    .map(({ userId, startTime, endTime }) => {
      const [start, end] = [new Date(startTime).getTime(), new Date(endTime).getTime()]
      if (Number.isNaN(start) || Number.isNaN(end)) {
        throw new Error("`getBusyTimes` returned a time that isn't a date.")
      }
      return { userId, start, end }
    })
    .filter(({ start, end }) => start < end)
}

/** An event that moves, so the time it had doesn't stand in the way of the hosts who had it on. */
export type OwnTime = Pick<EventRow, "id" | "startTime" | "endTime"> & {
  /** Hosts who are new to it. What their calendar has at that time is something else. */
  newHostIds?: readonly string[]
}

/** What reading someone's days leaves out, and the change that reads them. */
export type Reading = { leaveOut?: readonly OwnTime[] | undefined; draft?: KnownDays | undefined }

/**
 * What some people have on around a stretch of time, in as many queries for one of them as for fifty. A change passes
 * itself. Then this also finds the requests that ran out of everyone whose number it has, so nothing reads them again.
 */
export async function readDays(
  engine: Engine,
  userIds: readonly string[],
  asked: Range,
  { leaveOut = [], draft }: Reading = {}
): Promise<(userId: string) => HostDays> {
  const ids = unique(userIds)
  const numbered = ids.length === 0 ? [] : [...(draft?.numbers.keys() ?? [])]
  const window = { start: asked.start - margin, end: asked.end + margin }
  const [rows, outside] = await Promise.all([
    findIn<BusyRow>(
      engine.db,
      attendeeModel,
      "userId",
      [...ids, ...numbered],
      [
        // By when they start, so a day doesn't read everything that comes after it.
        {
          field: "startTime",
          operator: "gte",
          value: new Date(window.start - (longestEvent + longestBreak) * minute)
        },
        { field: "startTime", operator: "lt", value: new Date(window.end) },
        { field: "busyTo", operator: "gt", value: new Date(window.start) }
      ],
      busyFields
    ),
    readBusyTimes(engine, ids, window)
  ])
  // An app can copy events to a calendar and read that back, so what moves is in there too.
  const ownOf = (userId: string) =>
    leaveOut
      .filter(({ newHostIds }) => !newHostIds?.includes(userId))
      .map(({ startTime, endTime }) => ({ start: startTime.getTime(), end: endTime.getTime() }))
  const ownIds = new Set<string | null>(leaveOut.map(({ id }) => id))
  const [rowsOf, outsideOf] = [byUser(rows), byUser(outside)]
  for (const userId of numbered) {
    const ranOut = (rowsOf.get(userId) ?? []).filter((row) => hasRunOut(row, engine.now))
    draft?.ranOut.set(userId, { time: asked, rows: ranOut })
  }
  return (userId) => {
    // A request that nobody answered in time doesn't keep anyone busy, also before its timer has run.
    const theirs = (rowsOf.get(userId) ?? []).filter((row) => !ownIds.has(row.eventId) && !hasRunOut(row, engine.now))
    const others = (outsideOf.get(userId) ?? []).flatMap((one) => subtract([one], ownOf(userId)))
    const busy = merge([...theirs.map(busyRange).filter(isPresent), ...others])
    return { rows: theirs, outside: others, busy }
  }
}

const byUser = <Item extends { userId: string | null }>(items: readonly Item[]): Map<string | null, Item[]> =>
  groupsOf(items, ({ userId }) => userId)

type Busy = Pick<AttendeeRow, "busyFrom" | "busyTo">

export const busyRange = ({ busyFrom, busyTo }: Busy): Range | null =>
  busyFrom && busyTo ? { start: busyFrom.getTime(), end: busyTo.getTime() } : null

/** The rows that keep someone busy in a stretch of time. */
const rowsInTheWay = <Row extends Busy>(rows: readonly Row[], time: Range): Row[] =>
  rows.filter((row) => {
    const busy = busyRange(row)
    return busy !== null && overlaps(busy, time)
  })

/** An event's time with its breaks. */
export function withBreaks(start: number, end: number, settings: Bookable["settings"]): Range {
  return { start: start - settings.bufferBefore * minute, end: end + settings.bufferAfter * minute }
}

/** What's in the way of a host at a time, breaks included. */
const inTheWay = ({ rows, outside }: HostDays, time: Range) => ({
  rows: rowsInTheWay(rows, time),
  outside: outside.filter((busy) => overlaps(busy, time))
})

export const isFree = ({ busy }: Pick<HostDays, "busy">, time: Range): boolean => isClear(busy, time)

/** Says for a local date in a stretch of time whether a host has reached a limit of events that day. */
function dailyLimit(
  rows: readonly BusyRow[],
  { start: from, end: to }: Range,
  most: number | null,
  timeZone: string
): (start: number) => boolean {
  if (most === null) {
    return () => false
  }
  const counts = new Map<string, number>()
  for (const row of rows) {
    const time = row.startTime.getTime()
    if (row.role === "host" && row.busyFrom !== null && time >= from - margin && time < to + margin) {
      const date = dateAt(time, timeZone)
      counts.set(date, (counts.get(date) ?? 0) + 1)
    }
  }
  return (start) => (counts.get(dateAt(start, timeZone)) ?? 0) >= most
}

/** The first and last moment someone can book for, or `null` when booking isn't open. */
export function bookingWindow(
  settings: Bookable["settings"],
  timeZone: string,
  { now, isStaff }: Asking
): Range | null {
  const time = now.getTime()
  if (isStaff) {
    return { start: time + 1, end: Infinity }
  }
  const { opensAt, closesAt, minimumBookingNotice, availableDaysInFuture } = settings
  if ((opensAt !== null && time < Date.parse(opensAt)) || (closesAt !== null && time >= Date.parse(closesAt))) {
    return null
  }
  // The whole last day is open, and not only until the time it is now.
  const lastDate = addDays(dateAt(time, timeZone), availableDaysInFuture)
  return {
    start: Math.max(time + 1, time + minimumBookingNotice * minute),
    end: startOfDay(addDays(lastDate, 1), timeZone)
  }
}

const openWindow = ({ settings }: Bookable, { schedule }: HostSchedules, asking: Asking) =>
  bookingWindow(settings, schedule?.timeZone ?? "UTC", asking)

/** One host's own times: where their slots start, and what's open for them at any other moment. */
type OwnTimes = {
  /** When their own slots start, also the ones that are taken. */
  starts: number[]
  /** Where their slots count from at a time, or `null` when they can't host then. */
  originAt: (start: number) => number | null
}

function timesOf(bookable: Bookable, host: Host, asked: Range, asking: Asking): OwnTimes {
  const { schedule, defaultSchedule, rows, isMember } = host
  const { eventTypeId, settings, durationMinutes, places } = bookable
  const open = isMember ? openWindow(bookable, host, asking) : null
  const window = open && { start: Math.max(asked.start, open.start), end: Math.min(asked.end, open.end) }
  if (!schedule || !window || window.start >= window.end) {
    return { starts: [], originAt: () => null }
  }
  const duration = durationMinutes * minute
  const { timeZone } = schedule
  const own = openRanges(
    { schedule, defaultSchedule, hours: settings.hours },
    { start: window.start, end: window.end + duration }
  )
  const shared = places.openIn({ start: asked.start, end: asked.end + duration })
  const ranges = shared === null ? own : intersect(own, shared)
  const isFullOfThese = dailyLimit(
    settings.maxPerDay === null ? [] : rows.filter((row) => eventTypeId !== null && row.eventTypeId === eventTypeId),
    window,
    settings.maxPerDay,
    timeZone
  )
  const isFullOfAnything = dailyLimit(
    rows,
    window,
    defaultSchedule?.maxPerDay ?? null,
    defaultSchedule?.timeZone ?? timeZone
  )
  const known = new Map<number, number | null>()
  const findOrigin = (start: number) =>
    start < window.start ||
    start >= window.end ||
    isFullOfThese(start) ||
    isFullOfAnything(start) ||
    !isFree(host, withBreaks(start, start + duration, settings)) ||
    !isClear(places.taken, { start, end: start + duration })
      ? null
      : originOf(ranges, { start, end: start + duration }, timeZone)
  return {
    starts: slotStarts(ranges, window, {
      duration,
      interval: (settings.intervalMinutes ?? durationMinutes) * minute,
      timeZone
    }),
    originAt: (start) => {
      const before = known.get(start)
      const origin = before === undefined ? findOrigin(start) : before
      known.set(start, origin)
      return origin
    }
  }
}

type Times = ReadonlyMap<Host, OwnTimes>

const timesIn = (bookable: Bookable, team: Team<Host>, asked: Range, asking: Asking): Times =>
  new Map(everyoneIn(team).map((host) => [host, timesOf(bookable, host, asked, asking)]))

function startsOf(team: Team<Host>, times: Times): number[] {
  const found = new Set<number>()
  for (const host of everyoneIn(team)) {
    const { starts, originAt } = times.get(host)!
    const fixed = team.fixed.filter((other) => other !== host)
    const groups = team.groups.filter((group) => !group.includes(host))
    for (const start of starts) {
      const origin = found.has(start) ? null : originAt(start)
      const isOpenToo = (other: Host) => {
        const own = times.get(other)!.originAt(start)
        return own !== null && origin !== null && own <= origin
      }
      if (origin !== null && fixed.every(isOpenToo) && groups.every((group) => group.some(isOpenToo))) {
        found.add(start)
      }
    }
  }
  return [...found].sort((a, b) => a - b)
}

/**
 * When enough of a team can start an event in a stretch of time. Slots count from the start of the time that everyone
 * who'd attend shares, which is where the hours of one of them start. So each host's own slots are looked at, with
 * others who were already open where those count from. The page that shows the times and the call that books one agree.
 */
export const openStarts = (bookable: Bookable, team: Team<Host>, asked: Range, asking: Asking): number[] =>
  startsOf(team, timesIn(bookable, team, asked, asking))

/** Whether a host is open and free at a moment, whatever the others in their team do. */
export const canHostAt = (bookable: Bookable, host: Host, start: number, asking: Asking): boolean =>
  timesOf(bookable, host, { start, end: start + 1 }, asking).originAt(start) !== null

/** Whether one of a team's own slots starts at a moment, also when it's taken. */
export const hasSlotAt = (bookable: Bookable, team: Team<Host>, start: number, asking: Asking): boolean =>
  everyoneIn(team).some((host) => timesOf(bookable, host, { start, end: start + 1 }, asking).starts.includes(start))

type Preference = {
  /** Who may be booked over a conflict. They always can, and are only picked when nobody else can. */
  isOver?: ((host: Host) => boolean) | undefined
  /** While many people book at once, they're picked from the first few in line, and not all the same one. */
  among?: number
  /** Whoever was picked a moment ago stays picked if they still can. */
  before?: ReadonlySet<string>
}

/** A team at one moment. */
export function teamAt<Member extends Host>(bookable: Bookable, team: Team<Member>, start: number, asking: Asking) {
  const times = timesIn(bookable, team, { start, end: start + 1 }, asking)
  const canHost = (host: Host) => times.get(host)?.originAt(start) !== null
  return {
    /** Why it can't be booked then, or `null` when it can. */
    whyNotOpen(): Refusal | null {
      const isInWindow = (host: Host) => {
        const open = openWindow(bookable, host, asking)
        return open !== null && start >= open.start && start < open.end
      }
      if (!everyoneIn(team).some(isInWindow)) {
        return { code: "CLOSED", message: "That time can't be booked now." }
      }
      return startsOf(team, times).includes(start)
        ? null
        : { code: "TAKEN", message: "That time isn't open. Pick another one." }
    },
    /**
     * Picks who attends: the fixed hosts, and whoever of each group was booked longest ago and can. `null` when nobody
     * can.
     */
    pick({ isOver = () => false, among = 1, before = new Set() }: Preference = {}): Member[] | null {
      const canBeOver = (host: Host) => host.isMember && isOver(host)
      const picked = team.groups.map((group) => {
        const inTurn = byTurn(group)
        const able = inTurn.filter(canHost)
        return (
          able.find(({ userId }) => before.has(userId)) ??
          able[Math.floor(Math.random() * Math.min(among, able.length))] ??
          inTurn.find(canBeOver)
        )
      })
      return team.fixed.every((host) => canBeOver(host) || canHost(host)) && picked.every(isPresent)
        ? [...team.fixed, ...picked]
        : null
    }
  }
}

/** An event, and the time of it that something can be in the way of. */
export type Placing = {
  event: Pick<EventRow, "id" | "orgId">
  time: Range
  /** Which of the hosts it's about, when it isn't about all of them. */
  userIds?: readonly string[]
}

/**
 * Reads what some people have on around some events that a change gives them. A host can put something on top of their
 * own events, so this says what's there and refuses nothing.
 */
export async function findOverlaps(
  engine: Engine,
  placings: readonly Placing[],
  userIds: readonly string[],
  reading?: Reading
): Promise<Overlap[]> {
  const [first, ...others] = placings.map(({ time }) => time)
  if (!first || userIds.length === 0) {
    return []
  }
  const time = others.reduce(
    (whole, { start, end }) => ({ start: Math.min(whole.start, start), end: Math.max(whole.end, end) }),
    first
  )
  const daysOf = await readDays(engine, userIds, time, reading)
  return readOverlaps(
    engine,
    placings,
    userIds.map((userId) => ({ userId, ...daysOf(userId) }))
  )
}

/** What some hosts already have at the time of some events. What's from another organization stays unnamed. */
export async function readOverlaps(
  { db, actor }: Engine,
  placings: readonly Placing[],
  hosts: readonly (HostDays & { userId: string })[]
): Promise<Overlap[]> {
  const found = placings.flatMap(({ event, time, userIds }) =>
    hosts
      .filter(({ userId }) => userIds?.includes(userId) ?? true)
      .map((host) => ({ event, time, userId: host.userId, ...inTheWay(host, time) }))
  )
  const events = new Map(
    (
      await findIn<EventRow>(
        db,
        eventModel,
        "id",
        found.flatMap(({ rows }) => rows.map(({ eventId }) => eventId)).filter(isPresent)
      )
    ).map((other) => [other.id, other])
  )
  return found
    .flatMap(({ event, time, userId, rows, outside }) => [
      ...rows.flatMap(({ eventId }): Overlap[] => {
        const other = events.get(eventId ?? "")
        const isNamed = other && (other.orgId === event.orgId || userId === actor?.userId)
        // A break in the way isn't something they have on.
        return other && overlaps({ start: other.startTime.getTime(), end: other.endTime.getTime() }, time)
          ? [
              {
                userId,
                resourceId: null,
                startTime: other.startTime,
                endTime: other.endTime,
                eventId: isNamed ? other.id : null,
                title: isNamed ? other.title : null,
                forEventId: event.id
              }
            ]
          : []
      }),
      ...outside.map(({ start, end }): Overlap => ({
        userId,
        resourceId: null,
        startTime: new Date(start),
        endTime: new Date(end),
        eventId: null,
        title: null,
        forEventId: event.id
      }))
    ])
    .sort((a, b) => a.startTime.getTime() - b.startTime.getTime())
}
