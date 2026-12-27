// A second way to work out the dates of something that repeats, for tests to compare with the real one. It shares no code
// with it: a rule is a question to ask about each day, and a change is made to one date after the other.
import { dateAt, momentOf, offsetAt } from "./model.js"

const day = 24 * 60
/** How many days a rule is followed. */
const far = 1500

/** What a series and its dates both have, and one of them can have for itself. */
type Shared = {
  title: string
  location: string | null
  length: number
  hosts: readonly string[]
  /** What it uses, by the ids of the resources. */
  rooms: readonly string[]
}

/** Something else that uses rooms. */
export type ModelOther = { id: string; start: number; length: number; rooms: readonly string[] }

/** What's in the way of a date in a room: something else that has it on, or that it's closed. */
export type ModelClash = { date: ModelDate; other: { id: string }; room: string }

/** One date, with its times in minutes since 1970. */
export type ModelDate = Shared & {
  id: string
  /** The day that the rule gives it, counted since 1970, and the moment. */
  day: number
  planned: number
  start: number
  isOn: boolean
  own: Set<keyof Shared>
  people: Set<string>
}

/** The days a series has, from its first one to its last. Without a last one it goes on. */
type ModelRule = {
  isOnDay: (date: number) => boolean
  first: number
  last: number | null
  time: number
  timeZone: string
  /** The last day that was put on the calendar. */
  until: number
  /** Whether a day that it would have is left out. */
  isOut: (date: number) => boolean
  /** The last day that it was said to go on to, when it was. */
  lastSaid: number | null
}

/** When a series ends: after some number of dates, on a day, or never. */
export type ModelEnd = { count: number } | { last: number } | null

export type ModelChange = Partial<Shared> & {
  from?: string
  /** The day and the time that the first date moves to. */
  to?: { day: number; time: number }
  timeZone?: string
  end?: ModelEnd
  /** What someone picked for some dates alone, by their days once all of it has changed. */
  roomsOn?: RoomsOn
}

/** What some dates use, by their days. */
export type RoomsOn = ReadonlyMap<number, readonly string[]>

type Limits = { daysPlannedAhead: number; datesPerSeries: number }

export class Refused extends Error {
  constructor(readonly code: string) {
    super(code)
  }
}

const refuse = (code: string): never => {
  throw new Refused(code)
}

const isSameList = (one: readonly string[], other: readonly string[]) =>
  one.length === other.length && one.every((item) => other.includes(item))
const isSame = (one: unknown, other: unknown) =>
  Array.isArray(one) && Array.isArray(other) ? isSameList(one, other) : one === other

export const exists = (timeZone: string, date: number, time: number) => {
  const moment = momentOf(timeZone, date, time)
  return moment + offsetAt(timeZone, moment) === date * day + time
}

export const isMoved = ({ start, planned }: ModelDate) => start !== planned

export function seriesModel(
  shared: Shared,
  { end, roomsOn, ...typed }: Omit<ModelRule, "last" | "until" | "lastSaid"> & { end: ModelEnd; roomsOn: RoomsOn },
  { daysPlannedAhead, datesPerSeries }: Limits,
  clock: () => number,
  isClosed: (room: string, start: number, length: number) => boolean
) {
  const own = { ...shared }
  let dates: ModelDate[] = []
  const rule: ModelRule = { ...typed, last: null, until: typed.first - 1, lastSaid: null }
  let isMonthly = false
  const others: ModelOther[] = []

  /** What's in the way of some dates in the rooms that each wants. */
  const clashesOf = (wanted: ReadonlyMap<ModelDate, readonly string[]>): ModelClash[] =>
    [...wanted].flatMap(([date, ids]) =>
      (date.isOn ? ids : []).flatMap((room) => [
        ...[...dates.filter((other) => other !== date && other.isOn), ...others]
          .filter(({ rooms }) => rooms.includes(room))
          .filter((other) => date.start < other.start + other.length && other.start < date.start + date.length)
          .map((other) => ({ date, other, room })),
        ...(isClosed(room, date.start, date.length) ? [{ date, other: { id: "closed" }, room }] : [])
      ])
    )

  const isAhead = ({ start }: ModelDate) => start * 60_000 > clock()
  const today = () => dateAt(rule.timeZone, Math.floor(clock() / 60_000))
  const momentOn = (date: number) => momentOf(rule.timeZone, date, rule.time)
  /** Every day of the rule up to some day. One without that time on its clock isn't one of them. */
  const allUntil = (to: number) =>
    Array.from({ length: Math.max(0, to - rule.first + 1) }, (_, index) => rule.first + index).filter(
      (date) => rule.isOnDay(date) && exists(rule.timeZone, date, rule.time)
    )
  const daysUntil = (to: number) => allUntil(to).filter((date) => !rule.isOut(date))
  const daysOfRule = () => daysUntil(rule.last ?? rule.first + far)
  /** The first day that the rule gives from a moment on, in milliseconds. */
  const nextFrom = (from: number) => daysOfRule().find((date) => momentOn(date) * 60_000 >= from)

  const add = (days: readonly number[]) => {
    const added = days
      .filter((date) => momentOn(date) * 60_000 > clock())
      .map((date): ModelDate => {
        const start = momentOn(date)
        return { ...own, id: "", day: date, planned: start, start, isOn: true, own: new Set(), people: new Set() }
      })
    dates.push(...added)
    return added
  }

  /** Gives some dates what someone picked for them, or refuses a day that none of them is on. */
  const pick = (picked: RoomsOn, among: readonly ModelDate[]) => {
    for (const [date, rooms] of picked) {
      const found = among.filter((one) => one.day === date)
      if (found.length === 0) {
        refuse("INVALID_INPUT")
      }
      found.forEach((one) => {
        one.rooms = rooms
        one.own.add("rooms")
      })
    }
  }

  /** Puts the next dates on the calendar when it goes on, as its timer does. */
  const extend = () => {
    if (rule.last !== null) {
      return
    }
    const near = daysUntil(today() + daysPlannedAhead).filter((date) => date > rule.until)
    // There's always one after today, however far ahead it is.
    const isLeft = dates.some(({ isOn, start }) => isOn && dateAt(rule.timeZone, start) > today())
    const later = daysOfRule().filter((date) => date > rule.until && date > today())
    const next = isLeft || near.some((date) => date > today()) ? near : [...near, ...later.slice(0, 1)]
    for (const one of next) {
      // Nobody can be asked, so a date goes without a room that isn't free.
      for (const date of add([one])) {
        const taken = clashesOf(new Map([[date, date.rooms]])).map(({ room }) => room)
        date.rooms = date.rooms.filter((room) => !taken.includes(room))
      }
    }
    rule.until = next.at(-1) ?? rule.until
  }

  const setEnd = (wanted: ModelEnd): { last: number | null; added: number[] } => {
    if (wanted === null) {
      rule.last = null
      rule.lastSaid = null
      const added = daysUntil(today() + daysPlannedAhead).filter((date) => date > rule.until)
      return { last: null, added }
    }
    // A day that's left out is still one of a number of them.
    const days = allUntil(rule.first + far)
    const all = "count" in wanted ? days.slice(0, wanted.count) : days.filter((date) => date <= wanted.last)
    const ahead = all.filter((date) => date >= today() && !rule.isOut(date))
    if (ahead.length > datesPerSeries) {
      refuse("INVALID_INPUT")
    }
    rule.lastSaid = "count" in wanted ? null : wanted.last
    return { last: ahead.at(-1) ?? today() - 1, added: ahead.filter((date) => date > rule.until) }
  }

  /** The dates that a change is about, and the moment from which the rule changes, in milliseconds. */
  const reach = (from: string | undefined) => {
    const ahead = dates.filter(isAhead)
    if (from === undefined) {
      return { ahead, reached: ahead, moment: clock() + 1 }
    }
    const first = ahead.find(({ id }) => id === from) ?? refuse("CLOSED")
    return { ahead, reached: ahead.filter(({ start }) => start >= first.start), moment: first.planned * 60_000 }
  }

  /** Changes all of it, or refuses to. Returns the dates that moved, those with new hosts, and the ones that are new. */
  const update = ({ from, to, timeZone, end: wanted, roomsOn: picked = new Map(), ...fields }: ModelChange) => {
    const { ahead, reached, moment } = reach(from)
    if (reached.length === 0 && wanted === undefined) {
      refuse("CLOSED")
    }
    const zone = timeZone ?? rule.timeZone
    const isElsewhere = zone !== rule.timeZone
    let shift: { days: number; time: number } | null = null
    if (to || isElsewhere) {
      const first = reached
        .filter((date) => date.isOn && !isMoved(date))
        .reduce<ModelDate | null>((soonest, date) => (soonest && soonest.start <= date.start ? soonest : date), null)
      const nextDay = first?.day ?? nextFrom(moment)
      if (nextDay === undefined && to) {
        refuse("CONFLICT")
      }
      if (nextDay !== undefined) {
        if (to && !exists(zone, to.day, to.time)) {
          refuse("INVALID_INPUT")
        }
        const start = to ? momentOf(zone, to.day, to.time) : (first?.start ?? momentOn(nextDay))
        if (start * 60_000 <= clock()) {
          refuse("CLOSED")
        }
        const wall = start + offsetAt(zone, start)
        shift = { days: Math.floor(wall / day) - nextDay, time: ((wall % day) + day) % day }
      }
    }

    // The rule first, since it says when it all ends.
    const before = { ...rule }
    const isStillThere = nextFrom(moment)
    if (shift && isStillThere !== undefined) {
      const { days, time } = shift
      if (isMonthly && days !== 0) {
        refuse("INVALID_INPUT")
      }
      if (days !== 0 || time !== rule.time || timeZone !== undefined) {
        const { isOnDay, isOut, last, until, lastSaid } = before
        // The gaps up to there move with the dates around them. A later day stays the day it is.
        const settled = (lastSaid ?? until) + days
        Object.assign(rule, {
          isOnDay: (date: number) => date - days >= isStillThere && isOnDay(date - days),
          first: isStillThere + days,
          last: last === null ? null : last + days,
          until: until + days,
          isOut: (date: number) => (date <= settled ? isOut(date - days) : isOut(date)),
          lastSaid: lastSaid === null ? null : lastSaid + days,
          time
        })
      }
    }
    rule.timeZone = zone
    let ending: ReturnType<typeof setEnd> | null = null
    try {
      ending = wanted === undefined ? null : setEnd(wanted)
    } catch (error) {
      Object.assign(rule, before)
      throw error
    }

    const moves = (date: ModelDate) =>
      shift !== null && reached.includes(date) && (!isMoved(date) || date.planned * 60_000 >= moment)
    const last = ending?.last ?? null
    const isPast = (date: ModelDate) => last !== null && date.day + (moves(date) ? shift!.days : 0) > last
    const ended = ahead.filter((date) => date.isOn && isPast(date))
    const moved: ModelDate[] = []
    const joined = new Map<ModelDate, string[]>()
    const kept = reached.filter((one) => !ended.includes(one))
    const roomsBefore = new Map(kept.map((date) => [date, date.rooms]))
    for (const date of kept) {
      const was = { start: date.start, length: date.length, hosts: date.hosts }
      for (const name of Object.keys(fields) as (keyof Shared)[]) {
        if (!date.own.has(name) || isSame(date[name], own[name])) {
          Object.assign(date, { [name]: fields[name] })
          date.own.delete(name)
        }
      }
      if (moves(date)) {
        const isItsOwn = isMoved(date)
        date.day += shift!.days
        date.planned = momentOf(zone, date.day, shift!.time)
        date.start = isItsOwn ? date.start : date.planned
      }
      if (date.isOn && (date.start !== was.start || date.length !== was.length)) {
        moved.push(date)
      }
      joined.set(
        date,
        date.hosts.filter((userId) => !was.hosts.includes(userId))
      )
    }
    Object.assign(own, fields)
    ended.forEach((date) => (date.isOn = false))
    const added = add(ending?.added ?? [])
    if (ending) {
      rule.last = ending.last
      rule.until = ending.last ?? ending.added.at(-1) ?? rule.until
    }
    pick(picked, [...kept, ...added])
    const refitted = kept.map(
      (date) => [date, date.rooms.filter((room) => !roomsBefore.get(date)!.includes(room))] as const
    )
    const placed = [...moved, ...added].map((date) => [date, date.rooms] as const)
    return { moved, joined, added, clashes: clashesOf(new Map([...refitted, ...placed])) }
  }

  /** Cancels what's ahead, or refuses to. */
  const cancel = (from?: string) => {
    const { reached, moment } = reach(from)
    const next = nextFrom(moment)
    const ending = reached.filter((date) => date.isOn)
    if (ending.length === 0 && next === undefined && reached.length === 0 && dates.some((date) => date.isOn)) {
      refuse("CLOSED")
    }
    ending.forEach((date) => (date.isOn = false))
    if (next !== undefined) {
      rule.last = next - 1
      rule.lastSaid = next - 1
      rule.until = Math.min(rule.until, next - 1)
    }
  }

  /** Keeps everything as it is now. What this returns brings that back. */
  const save = () => {
    const before = { own: { ...own }, rule: { ...rule }, dates: [...dates] }
    const each = dates.map((date) => ({ ...date, own: new Set(date.own), people: new Set(date.people) }))
    return () => {
      Object.assign(own, before.own)
      Object.assign(rule, before.rule)
      dates = before.dates
      dates.forEach((date, index) => Object.assign(date, each[index]))
    }
  }

  if (rule.isOut(rule.first)) {
    refuse("INVALID_INPUT")
  }
  const { last, added } = setEnd(end)
  rule.last = last
  pick(roomsOn, add(added))
  rule.until = last ?? added.at(-1) ?? rule.until
  return {
    own,
    rule,
    others,
    clashesOf,
    save,
    dates: () => dates,
    isAhead,
    today,
    update,
    cancel,
    extend,
    /** The days of the month can't move. */
    keepDays: () => void (isMonthly = true),
    /** Sorts them as a list shows them. */
    sort: () => (dates = dates.sort((a, b) => a.start - b.start || (a.id < b.id ? -1 : 1)))
  }
}
