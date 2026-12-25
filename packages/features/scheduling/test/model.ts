// A second way to work out when something can be booked, for tests to compare with the real one. It shares no code with
// it, and is as simple as it can be: it looks at each minute, and at each set of hosts who could attend.
import type { DateOverride, WeeklyHours } from "../src/index.js"

export type ModelSchedule = {
  timeZone: string
  hours: WeeklyHours
  overrides: readonly DateOverride[]
  maxPerDay: number | null
}

export type ModelHost = {
  userId: string
  schedule: ModelSchedule
  defaultSchedule: ModelSchedule
  isFixed: boolean
  group: string | null
}

export type ModelEventType = {
  id: string
  availabilityMethod: "collective" | "maxAvailability" | "maxFairness"
  durationMinutes: number
  intervalMinutes: number | null
  bufferBefore: number
  bufferAfter: number
  minimumBookingNotice: number
  availableDaysInFuture: number
  maxPerDay: number | null
  hours: WeeklyHours | null
  requiresConfirmation: boolean
  confirmWithin: number | null
  hosts: readonly ModelHost[]
  /** What a booking uses unless someone says something else, by the ids of the resources. */
  rooms?: readonly string[]
}

/** An event that's on, with its times in minutes since 1970 and when each of its hosts got it. */
export type ModelEvent = {
  /** As it was when it was booked. A change to it later doesn't reach the event. */
  eventType: ModelEventType
  hosts: Map<string, number>
  /** Whoever booked it, when they have an account. */
  bookedBy: string | null
  /** Whether someone with an account is coming too, when several people can. */
  hasPlace?: (userId: string) => boolean
  start: number
  /** When it's over unless a host confirms it, in milliseconds. */
  answerBy: number | null
  /** What it uses, which nothing else can at that time. */
  rooms?: readonly string[]
}

export type ModelBusy = { userId: string; start: number; end: number }

const day = 24 * 60
const weekdays = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"] as const

const formats = new Map<string, Intl.DateTimeFormat>()
const offsets = new Map<string, Map<number, number>>()

/** The minutes a zone is ahead at a moment. Clocks only ever change on a quarter of an hour. */
export function offsetAt(timeZone: string, time: number): number {
  const quarter = Math.floor(time / 15) * 15
  const found = offsets.get(timeZone) ?? new Map<number, number>()
  offsets.set(timeZone, found)
  const known = found.get(quarter)
  if (known !== undefined) {
    return known
  }
  const format =
    formats.get(timeZone) ??
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric"
    })
  formats.set(timeZone, format)
  const parts = Object.fromEntries(
    format.formatToParts(quarter * 60_000).map(({ type, value }) => [type, Number(value)])
  ) as Record<"year" | "month" | "day" | "hour" | "minute", number>
  const wall = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute) / 60_000
  found.set(quarter, wall - quarter)
  return wall - quarter
}

/** A local date, as days since 1970. */
export const dateAt = (timeZone: string, time: number) => Math.floor((time + offsetAt(timeZone, time)) / day)
const textOf = (date: number) => new Date(date * day * 60_000).toISOString().slice(0, 10)

/** The first moment a clock shows a time, or as long after a skipped hour as the time is into it. */
export function momentOf(timeZone: string, date: number, minutes: number): number {
  const wall = date * day + minutes
  for (let quarter = Math.floor((wall - 15 * 60) / 15) * 15; quarter < wall + 13 * 60; quarter += 15) {
    const time = wall - offsetAt(timeZone, quarter)
    if (time >= quarter && time < quarter + 15) {
      return time
    }
  }
  return wall - offsetAt(timeZone, wall - 15 * 60)
}

const minutesOf = (text: string) => Number(text.slice(0, 2)) * 60 + Number(text.slice(3))

const isAbout = (override: DateOverride, date: string) =>
  override.date === undefined ? override.from <= date && date <= override.to : override.date === date

const isDayOff = ({ overrides }: ModelSchedule, date: string) =>
  overrides.some((override) => override.hours.length === 0 && isAbout(override, date))

/**
 * Everything that happens between two moments, looked at a minute at a time. `locations` has the hours of the ones that
 * event types are at now, by the ids of those, and `rooms` those of each resource, or `null` for one that's always open.
 */
export function modelOf(
  first: number,
  last: number,
  defaults: ReadonlyMap<string, ModelSchedule>,
  locations: ReadonlyMap<string, ModelSchedule> = new Map(),
  rooms: ReadonlyMap<string, ModelSchedule | null> = new Map()
) {
  const events: ModelEvent[] = []
  const outside: ModelBusy[] = []
  const known = new Map<ModelEventType, Map<string, Uint8Array>>()
  /** The same with a location's hours, by the hours of the host. */
  const knownThere = new Map<ModelSchedule, Map<Uint8Array, Uint8Array>>()

  const mark = (minutes: Uint8Array, start: number, end: number, value: 0 | 1) =>
    void minutes.fill(value, Math.max(0, start - first), Math.max(0, end - first))

  const eachDate = (timeZone: string, visit: (date: number) => void) => {
    for (let date = dateAt(timeZone, first) - 1; date <= dateAt(timeZone, last) + 1; date += 1) {
      visit(date)
    }
  }

  /** The minutes that some hours are open, by a schedule's clock. */
  function minutesIn(timeZone: string, hoursOn: (date: number) => WeeklyHours["MO"]): Uint8Array {
    const minutes = new Uint8Array(last - first)
    eachDate(timeZone, (date) => {
      for (const [from, to] of hoursOn(date) ?? []) {
        mark(minutes, momentOf(timeZone, date, minutesOf(from)), momentOf(timeZone, date, minutesOf(to)), 1)
      }
    })
    return minutes
  }

  const weekly = (hours: WeeklyHours, date: number) => hours[weekdays[(((date + 4) % 7) + 7) % 7]!]

  /** The minutes that a schedule is open, by itself. */
  const minutesOpen = (schedule: ModelSchedule) =>
    minutesIn(schedule.timeZone, (date) => {
      const own = schedule.overrides.find((override) => isAbout(override, textOf(date)))
      return isDayOff(schedule, textOf(date)) ? [] : (own?.hours ?? weekly(schedule.hours, date))
    })

  function openMinutes({ schedule, defaultSchedule }: Pick<ModelHost, "schedule" | "defaultSchedule">) {
    const open = minutesOpen(schedule)
    if (schedule !== defaultSchedule) {
      eachDate(defaultSchedule.timeZone, (date) => {
        if (isDayOff(defaultSchedule, textOf(date))) {
          const { timeZone } = defaultSchedule
          mark(open, momentOf(timeZone, date, 0), momentOf(timeZone, date + 1, 0), 0)
        }
      })
    }
    return open
  }

  /** The minutes a host is open for an event type, whatever they have on. */
  function openFor(eventType: ModelEventType, host: ModelHost): Uint8Array {
    const found = known.get(eventType) ?? new Map<string, Uint8Array>()
    known.set(eventType, found)
    const before = found.get(host.userId)
    if (before) {
      return before
    }
    const open = openMinutes(host)
    const { hours } = eventType
    if (hours) {
      const own = minutesIn(host.schedule.timeZone, (date) => weekly(hours, date))
      own.forEach((isOpen, index) => {
        if (isOpen === 0) {
          open[index] = 0
        }
      })
    }
    found.set(host.userId, open)
    return open
  }

  /** Which of some minutes a location or a resource is open too. */
  function openAt(location: ModelSchedule | null | undefined, open: Uint8Array): Uint8Array {
    if (!location) {
      return open
    }
    const found = knownThere.get(location) ?? new Map<Uint8Array, Uint8Array>()
    knownThere.set(location, found)
    const before = found.get(open)
    if (before) {
      return before
    }
    const there = minutesOpen(location)
    const both = open.map((isOpen, index) => Math.min(isOpen, there[index]!))
    found.set(open, both)
    return both
  }

  /** Whether nothing else has some resources on, whatever breaks its hosts have. */
  const isFree = (ids: readonly string[], [from, to]: readonly [number, number], leaveOut: ModelEvent | null) =>
    !events.some(({ rooms: used = [], start, eventType: { durationMinutes }, ...event }) =>
      start !== leaveOut?.start || event.hosts !== leaveOut.hosts
        ? used.some((id) => ids.includes(id)) && start < to && from < start + durationMinutes
        : false
    )

  /** What keeps someone from hosting: what they host with its breaks, what they booked, and what the app says. */
  const busyOf = (userId: string, leaveOut: ModelEvent | null) => [
    ...events
      .filter((event) => event !== leaveOut)
      .flatMap(({ eventType, hosts, bookedBy, start, hasPlace }) => [
        ...(hosts.has(userId)
          ? [
              {
                start: start - eventType.bufferBefore,
                end: start + eventType.durationMinutes + eventType.bufferAfter
              }
            ]
          : []),
        ...(bookedBy === userId || hasPlace?.(userId) ? [{ start, end: start + eventType.durationMinutes }] : [])
      ]),
    ...outside
      .filter((busy) => busy.userId === userId)
      .flatMap(({ start, end }) => {
        if (!leaveOut) {
          return [{ start, end }]
        }
        // An app can copy events to a calendar, so what the calendar has at the event's own time may be the event.
        const own = { start: leaveOut.start, end: leaveOut.start + leaveOut.eventType.durationMinutes }
        return [
          { start, end: Math.min(end, own.start) },
          { start: Math.max(start, own.end), end }
        ].filter((busy) => busy.start < busy.end)
      })
  ]

  /** Someone who was put on an event and isn't one of its type's hosts goes by their default hours. */
  const hostOf = ({ hosts }: ModelEventType, userId: string): ModelHost => {
    const schedule = defaults.get(userId)!
    return (
      hosts.find((host) => host.userId === userId) ?? {
        userId,
        schedule,
        defaultSchedule: schedule,
        isFixed: false,
        group: null
      }
    )
  }

  type Asking = {
    /** In milliseconds. */
    now: number
    /** Hosts aren't held to a notice, or to how far ahead it's open. */
    isStaff: boolean
    leaveOut?: ModelEvent | null
    /** Other resources than the event type's. */
    rooms?: readonly string[] | undefined
  }

  /** Where a host's slots count from at a time, or `null` when they can't host then. */
  function originOf(
    eventType: ModelEventType,
    host: ModelHost,
    start: number,
    { now, isStaff, leaveOut = null, rooms: wanted = eventType.rooms ?? [] }: Asking
  ): number | null {
    const { timeZone } = host.schedule
    const open = [locations.get(eventType.id), ...wanted.map((id) => rooms.get(id))].reduce<Uint8Array>(
      (left, place) => openAt(place, left),
      openFor(eventType, host)
    )
    const end = start + eventType.durationMinutes
    if (start < first || open.subarray(start - first, end - first).includes(0)) {
      return null
    }
    const lastDate = dateAt(timeZone, Math.floor(now / 60_000)) + eventType.availableDaysInFuture
    if (
      start * 60_000 <= now ||
      (!isStaff &&
        (start * 60_000 < now + eventType.minimumBookingNotice * 60_000 || dateAt(timeZone, start) > lastDate))
    ) {
      return null
    }
    if (!isFree(wanted, [start, end], leaveOut)) {
      return null
    }
    const [from, to] = [start - eventType.bufferBefore, end + eventType.bufferAfter]
    if (busyOf(host.userId, leaveOut).some((busy) => busy.start < to && from < busy.end)) {
      return null
    }
    const hosted = events.filter((event) => event !== leaveOut && event.hosts.has(host.userId))
    const onThatDay = (zone: string) => hosted.filter((event) => dateAt(zone, event.start) === dateAt(zone, start))
    const ofThese = onThatDay(timeZone).filter((event) => event.eventType.id === eventType.id)
    const { maxPerDay, timeZone: ownZone } = host.defaultSchedule
    if (ofThese.length >= (eventType.maxPerDay ?? Infinity) || onThatDay(ownZone).length >= (maxPerDay ?? Infinity)) {
      return null
    }
    const midnight = momentOf(timeZone, dateAt(timeZone, start), 0)
    const opened = open.lastIndexOf(0, start - first) + 1 + first
    return opened < midnight - 7 * day ? midnight : opened
  }

  const turnOf = (eventType: ModelEventType, userId: string) =>
    Math.max(
      0,
      ...events.filter((event) => event.eventType.id === eventType.id).map(({ hosts }) => hosts.get(userId) ?? 0)
    )

  /** Whoever waited longest first. */
  const inTurn = (eventType: ModelEventType, hosts: readonly ModelHost[]) =>
    [...hosts].sort(
      (a, b) => turnOf(eventType, a.userId) - turnOf(eventType, b.userId) || (a.userId < b.userId ? -1 : 1)
    )

  function teamOf({ hosts, availabilityMethod }: ModelEventType) {
    const isFixed = (host: ModelHost) => availabilityMethod === "collective" || host.isFixed
    const names = new Set(hosts.filter((host) => !isFixed(host)).map(({ group }) => group))
    return {
      fixed: hosts.filter(isFixed),
      groups: [...names].map((name) => hosts.filter((host) => !isFixed(host) && host.group === name))
    }
  }

  function startsOf(
    eventType: ModelEventType,
    { fixed, groups }: ReturnType<typeof teamOf>,
    [from, to]: readonly [number, number],
    asking: Asking
  ): number[] {
    const sets = groups.reduce<ModelHost[][]>(
      (made, group) => made.flatMap((set) => group.map((host) => [...set, host])),
      [[...fixed]]
    )
    const interval = eventType.intervalMinutes ?? eventType.durationMinutes
    const starts: number[] = []
    for (let start = from; start < to; start += 1) {
      const origins = new Map<ModelHost, number | null>()
      const originFor = (host: ModelHost) => {
        if (!origins.has(host)) {
          origins.set(host, originOf(eventType, host, start, asking))
        }
        return origins.get(host)!
      }
      const isOpen = sets.some((set) => {
        const open = set.map(originFor).filter((origin) => origin !== null)
        return open.length === set.length && set.length > 0 && (start - Math.max(...open)) % interval === 0
      })
      if (isOpen) {
        starts.push(start)
      }
    }
    return starts
  }

  return {
    events,
    outside,
    /** Every start that can be booked. */
    openStarts: (eventType: ModelEventType, asked: readonly [number, number], asking: Asking) =>
      startsOf(eventType, teamOf(eventType), asked, asking),
    /** The starts that a page shows. */
    shownStarts(eventType: ModelEventType, asked: readonly [number, number], asking: Asking): number[] {
      const { fixed, groups } = teamOf(eventType)
      const longestAgo = groups.map((group) => inTurn(eventType, group).slice(0, Math.ceil(group.length / 2)))
      const fair =
        eventType.availabilityMethod === "maxFairness"
          ? startsOf(eventType, { fixed, groups: longestAgo }, asked, asking)
          : []
      return fair.length > 0 ? fair : startsOf(eventType, { fixed, groups }, asked, asking)
    },
    /**
     * Where an event can move to. It keeps its hosts, so they all have to be free. When others keep its old time, the
     * hosts still have that on.
     */
    startsToMove(
      event: ModelEvent,
      asked: readonly [number, number],
      asking: Asking,
      { isKept = false }: { isKept?: boolean } = {}
    ): number[] {
      const hosts = [...event.hosts.keys()].map((userId) => hostOf(event.eventType, userId))
      const leaveOut = isKept ? null : event
      const { rooms: own = [] } = event
      return startsOf(event.eventType, { fixed: hosts, groups: [] }, asked, { ...asking, leaveOut, rooms: own })
    },
    /** Whether someone can still get into an event that's there, by when it is. */
    isInWindow({ start, eventType }: ModelEvent, timeZone: string, { now, isStaff }: Asking): boolean {
      const lastDate = dateAt(timeZone, Math.floor(now / 60_000)) + eventType.availableDaysInFuture
      const isSoonEnough = start * 60_000 >= now + eventType.minimumBookingNotice * 60_000
      return start * 60_000 > now && (isStaff || (isSoonEnough && dateAt(timeZone, start) <= lastDate))
    },
    /** Who should get a booking. */
    hostsFor(eventType: ModelEventType, start: number, asking: Asking): string[] {
      const { fixed, groups } = teamOf(eventType)
      const canHost = (host: ModelHost) => originOf(eventType, host, start, asking) !== null
      return [...fixed, ...groups.map((group) => inTurn(eventType, group).find(canHost)!)].map(({ userId }) => userId)
    },
    /** Who hosts every event of a type: the fixed ones, and whoever is the only one in a group. */
    alwaysHosting(eventType: ModelEventType): string[] {
      const { fixed, groups } = teamOf(eventType)
      return [...fixed, ...groups.filter((group) => group.length === 1).flat()].map(({ userId }) => userId)
    },
    /** The stretches when some people and resources are all free. */
    sharedTimes(userIds: readonly string[], [from, to]: readonly [number, number], ids: readonly string[] = []) {
      const free = ids.reduce<Uint8Array>(
        (left, id) => openAt(rooms.get(id), left).slice(),
        new Uint8Array(last - first).fill(1)
      )
      for (const { rooms: used = [], start, eventType } of events) {
        if (used.some((id) => ids.includes(id))) {
          mark(free, start, start + eventType.durationMinutes, 0)
        }
      }
      for (const userId of userIds) {
        const schedule = defaults.get(userId)!
        const open = openMinutes({ schedule, defaultSchedule: schedule })
        open.forEach((isOpen, index) => {
          if (isOpen === 0) {
            free[index] = 0
          }
        })
        busyOf(userId, null).forEach(({ start, end }) => mark(free, start, end, 0))
      }
      const stretches: { start: number; end: number }[] = []
      for (let time = from; time < to; time += 1) {
        const before = stretches.at(-1)
        if (free[time - first] === 1) {
          if (before?.end === time) {
            before.end = time + 1
          } else {
            stretches.push({ start: time, end: time + 1 })
          }
        }
      }
      return stretches
    }
  }
}
