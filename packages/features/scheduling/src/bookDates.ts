// Booking an appointment several times over, with the same hosts on every date.
import { canHostAt, hasSlotAt, readDays, readOverlaps, teamAt, withBreaks, type Asking } from "./availability.js"
import { placeBooker, refuseDates, sendNew, whoBooks } from "./booker.js"
import { logSeries, makeChange, type Draft } from "./change.js"
import { findIn, isPresent, unique, type Engine } from "./engine.js"
import { refuseInput, SchedulingError } from "./errors.js"
import { isOpenNow, readHosts } from "./eventTypes.js"
import { readFree } from "./freeTimes.js"
import { bookableAs, readHostDays } from "./getAvailability.js"
import { byTurn, everyoneIn, teamOf, withHost, type Team } from "./hosting.js"
import { answerInvited, joinPlaces } from "./joinEvent.js"
import { isBooked, loadAround, readDirectory, type LoadedBooking, type LoadedEvent } from "./load.js"
import { minute } from "./localTime.js"
import { refuse, type Refusal } from "./notice.js"
import { readNumbers } from "./numbers.js"
import { pickForDates } from "./pickForDates.js"
import { giveTurns, hostIds } from "./places.js"
import { isWithin, overlaps, type Range } from "./ranges.js"
import type { Overlap } from "./records.js"
import { localTimeAt, plannedDates, withEnd } from "./recurrence.js"
import { endInTheWay } from "./requests.js"
import { eventModel, type EventRow } from "./schema.js"
import { findShared, hasSameHosts, isInWindow, type Shared } from "./seats.js"
import { addSeries, planSeries } from "./series.js"
import {
  fewHosts,
  notAmong,
  patientLooks,
  placeOthers,
  readThere,
  settingsOf,
  type PickedHost,
  type WantedSlot
} from "./slot.js"
import { setTimer } from "./timers.js"

const isTaken: Refusal = { code: "TAKEN", message: "That time isn't open. Pick another one." }
const isFull: Refusal = { code: "FULL", message: "That time is full. Pick another one." }
const isTooMany: Refusal = { code: "FULL", message: "That's more people than fit." }
const isBusy: Refusal = { code: "TAKEN", message: "Someone who comes along isn't free then. Pick another time." }
const hasPlace: Refusal = {
  code: "CONFLICT",
  message: "Whoever this is for has a place then already. Invite the others to that event instead."
}

/** What becomes of one of the dates. */
type PlannedDate = Range & {
  /** Why it can't be booked, or `null` when it can. */
  refusal: Refusal | null
  /** An event that's there already. Without one, a new one is made. */
  shared: Shared | null
  /** Whether whoever books has a place in it already. */
  isOwn: boolean
}

type Plan = { hosts: PickedHost[]; timeZone: string; dates: PlannedDate[] }

/** How often it looks again when others book the same time, before it says that it's too busy. */
const mostLooks = 10

/** The event type's rule, with as many dates as someone books. */
const ruleOf = ({ opened, input }: WantedSlot): string => {
  const { recurrence, maxOccurrences } = opened.row.settings
  const count = input.recurrenceCount ?? 1
  if (recurrence === null) {
    return refuseInput("This doesn't repeat, so it can only be booked once.", ["recurrenceCount"])
  }
  if (count > maxOccurrences) {
    refuseInput(`Up to ${maxOccurrences} dates can be booked at once.`, ["recurrenceCount"])
  }
  return withEnd(recurrence, { count })
}

/** Works out the dates for each time zone that a host can have. It's always the same time of day there. */
function datesByZone(slot: WantedSlot): (timeZone: string) => number[] {
  const { startTime } = slot
  const recurrence = ruleOf(slot)
  const known = new Map<string, number[]>()
  return (timeZone) => {
    const before = known.get(timeZone)
    if (before) {
      return before
    }
    const repeat = { recurrence, startTime: localTimeAt(startTime, timeZone), timeZone }
    const starts = plannedDates(repeat, { most: slot.input.recurrenceCount ?? 1 }).map((date) =>
      date.startTime.getTime()
    )
    const dates = starts[0] === startTime.getTime() ? starts : []
    known.set(timeZone, dates)
    return dates
  }
}

/** Who can be picked for every date, in the order of their turns. */
function lineUp(team: Team<PickedHost>, looks: number, before: ReadonlySet<string>): Team<PickedHost> {
  const rush = Math.max(0, looks - patientLooks)
  return {
    fixed: team.fixed,
    groups: team.groups.map((group) => {
      const line = byTurn(group)
      // While many people book at once, each takes one of the first few, and stays with them.
      const first =
        rush === 0
          ? undefined
          : (line.find(({ userId }) => before.has(userId)) ??
            line[Math.floor(Math.random() * Math.min(2 ** rush, line.length))])
      return first ? [first, ...line.filter((host) => host !== first)] : line
    })
  }
}

/** The hosts of an event, when they're who'd attend one of a team. */
function inTeam({ fixed, groups }: Team<PickedHost>, userIds: readonly string[]): PickedHost[] | null {
  const isHere = ({ userId }: PickedHost) => userIds.includes(userId)
  const picked = [...fixed.filter(isHere), ...groups.map((group) => group.find(isHere)).filter(isPresent)]
  return picked.length === fixed.length + groups.length && picked.length === userIds.length ? picked : null
}

/**
 * Looks at who can host which dates, and picks the hosts with the most of them. Everything it goes by is read here, so
 * it has to come after the numbers of whoever is picked.
 */
async function look(
  { engine }: Draft,
  slot: WantedSlot,
  datesIn: (timeZone: string) => number[],
  { looks, before }: { looks: number; before: ReadonlySet<string> }
): Promise<Plan> {
  const { opened, input, wanted, hostId, isByStaff, isOver, attendeeIds, others, readOwn } = slot
  const { row } = opened
  const { allowConflicts = false, skipTaken = false } = input
  const { capacity, availabilityMethod, durationMinutes } = row.settings
  const bookable = bookableAs(row)
  const first = slot.startTime.getTime()
  const length = durationMinutes * minute
  const asking: Asking = { now: engine.now, isStaff: isByStaff }
  // Only the first date has to be within the days that can be booked.
  const askingFor = (start: number): Asking => (start === first ? asking : { now: engine.now, isStaff: true })

  const readTeam = async () => {
    const refs = await readHosts(engine, [row.id])
    const hosts = await readHostDays(engine, { orgId: row.orgId, hosts: refs }, { start: first, end: first + length })
    const everyone = teamOf(availabilityMethod, hosts)
    return lineUp(hostId === undefined ? everyone : withHost(everyone, hostId), looks, before)
  }
  const team = await readTeam()
  const zoneOf = ({ schedule }: PickedHost) => schedule?.timeZone ?? wanted.booker.timeZone ?? "UTC"
  // The first host's time of day counts.
  const leaders = team.fixed.length > 0 ? team.fixed.slice(0, 1) : (team.groups[0] ?? [])
  const zones = unique(leaders.map(zoneOf)).filter((timeZone) => datesIn(timeZone).length > 0)
  if (leaders.length > 0 && zones.length === 0) {
    refuseInput("The `startTime` has to be on one of the days that this repeats on.", ["startTime"])
  }
  const starts = unique(zones.flatMap(datesIn)).sort((a, b) => a - b)
  const all = { start: first, end: (starts.at(-1) ?? first) + length }

  // Read after the hosts' days, so an event that someone else makes in between is one to join.
  const readShared = async () => {
    const found = capacity === null ? [] : await findShared(engine, [row.id], { starts })
    return found.filter((one) => isInWindow(one, askingFor(one.event.startTime.getTime())))
  }
  const whyNotFirst = isOver ? null : teamAt(bookable, team, first, asking).whyNotOpen()
  const daysOf = await readDays(
    engine,
    everyoneIn(team).map(({ userId }) => userId),
    all
  )
  for (const host of everyoneIn(team)) {
    Object.assign(host, daysOf(host.userId))
  }
  const [shared, freeOf] = [await readShared(), await readFree(engine, attendeeIds, all)]
  const sharedAt = (start: number) => shared.filter(({ event }) => event.startTime.getTime() === start)
  if (whyNotFirst && sharedAt(first).length === 0) {
    // Others can have it already. A time that nobody's slots start at can't be booked, whatever the other dates are.
    if (whyNotFirst.code === "CLOSED" || !hasSlotAt(bookable, team, first, asking)) {
      refuse(whyNotFirst)
    }
  }
  const own = await readOwn(shared.map(({ event }) => event))
  const mine = shared.filter(({ event }) => own.some(({ eventId }) => eventId === event.id))
  const there = await readThere(
    engine,
    mine.map(({ event }) => event.id),
    slot
  )

  const known = new Map<PickedHost, Map<number, boolean>>()
  const canHost = (host: PickedHost, start: number) => {
    const theirs = known.get(host) ?? new Map<number, boolean>()
    known.set(host, theirs)
    const can =
      theirs.get(start) ?? (!(start === first && whyNotFirst) && canHostAt(bookable, host, start, askingFor(start)))
    theirs.set(start, can)
    return can
  }
  const canBeOver = (host: PickedHost) => host.isMember && isOver?.(host) === true
  const comeAlong = (userIds: readonly string[], time: Range) =>
    notAmong(attendeeIds, userIds).every((userId) => isWithin(freeOf(userId), time)) ? null : isBusy

  const planOf = (hosts: PickedHost[]): Plan => {
    const timeZone = zoneOf(hosts[0]!)
    const userIds = hosts.map(({ userId }) => userId)
    const seats = 1 + notAmong(others, userIds).length
    let last: Range | null = null
    const dates = datesIn(timeZone).map((start): PlannedDate => {
      const time = { start, end: start + length }
      const has = mine.find(({ event }) => event.startTime.getTime() === start)
      if (has) {
        const isThere = notAmong(others, has.hostIds).every((userId) => there(userId, has.event.id))
        return { ...time, refusal: isThere ? null : hasPlace, shared: has, isOwn: true }
      }
      const theirs = sharedAt(start).filter((one) => hasSameHosts(one.hostIds, userIds))
      const open = theirs.find((one) => one.seats >= seats)
      // A host can let people in past the seats, rather than host two at once.
      const joined = open ?? (allowConflicts ? theirs.find((one) => one.room >= seats) : undefined)
      if (joined) {
        const taken = { start, end: joined.event.endTime.getTime() }
        return { ...taken, refusal: comeAlong(userIds, taken), shared: joined, isOwn: false }
      }
      const busy = withBreaks(time.start, time.end, row.settings)
      const isOpen = hosts.every((host) => canHost(host, start) || canBeOver(host))
      const refusals = [
        theirs.length > 0 ? isFull : null,
        capacity !== null && capacity < seats ? isTooMany : null,
        isOpen && !(last && overlaps(last, busy)) ? null : isTaken,
        comeAlong(userIds, time)
      ]
      const refusal = refusals.find(isPresent) ?? null
      last = refusal ? last : busy
      return { ...time, refusal, shared: null, isOwn: false }
    })
    return { hosts, timeZone, dates }
  }

  /** The hosts to try, the ones that go first at the front. */
  function* candidates(): Generator<PickedHost[]> {
    const joining = (some: readonly Shared[]) =>
      some
        .map(({ hostIds: userIds }) => inTeam(team, userIds))
        .filter(isPresent)
        .filter(([host]) => host && zones.includes(zoneOf(host)))
    yield* joining(sharedAt(first))
    for (const isPicked of [() => true, canBeOver]) {
      // Each time zone has dates of its own, so whoever goes first there is picked for those.
      const picks = zones.flatMap((timeZone) => {
        const here = ([group = [], ...rest]: PickedHost[][]) => [
          group.filter((host) => zoneOf(host) === timeZone),
          ...rest
        ]
        const groups = (team.fixed.length > 0 ? team.groups : here(team.groups)).map((group) => group.filter(isPicked))
        const isOwn = (start: number) => mine.some(({ event }) => event.startTime.getTime() === start)
        const dates = datesIn(timeZone).filter((start) => !isOwn(start))
        return [pickForDates({ fixed: team.fixed, groups }, dates, canHost)].filter(isPresent)
      })
      const line = team.groups[0] ?? []
      yield* picks.sort((a, b) => line.indexOf(a[0]!) - line.indexOf(b[0]!))
      if (!isOver) {
        break
      }
    }
    yield* joining(shared)
  }

  const isOpen = ({ refusal }: PlannedDate) => refusal === null
  let best: Plan | null = null
  for (const hosts of candidates()) {
    const plan = planOf(hosts)
    if (!best || plan.dates.filter(isOpen).length > best.dates.filter(isOpen).length) {
      best = plan
    }
    if (best.dates.every(isOpen)) {
      break
    }
  }
  if (!best) {
    return refuse(isTaken)
  }
  const refused = best.dates.filter((date) => !isOpen(date))
  if (refused.length > 0 && (!skipTaken || refused.length === best.dates.length)) {
    refuseDates(
      engine,
      refused.map(({ start, refusal }) => ({ path: new Date(start).toISOString(), refusal: refusal! })),
      refused.length === best.dates.length
    )
  }
  return best
}

/** Loads the events to join, with who's in them read after their numbers. `null` when one isn't as it was. */
async function loadJoined(
  { db, config, now }: Engine,
  { hosts, dates }: Plan,
  { others, readOwn, input }: WantedSlot
): Promise<Map<number, LoadedEvent> | null> {
  const shared = dates.filter((date) => date.refusal === null && date.shared)
  const rows = await findIn<EventRow>(
    db,
    eventModel,
    "id",
    shared.map((date) => date.shared!.event.id)
  )
  const loaded = new Map((await loadAround({ db, config, now }, rows, readOwn)).map((one) => [one.event.id, one]))
  const userIds = hosts.map(({ userId }) => userId)
  const isAsItWas = ({ start, shared: one, isOwn }: PlannedDate) => {
    const found = loaded.get(one!.event.id)
    if (found?.event.status !== "scheduled" || found.event.startTime.getTime() !== start) {
      return false
    }
    const { crowd, event } = found
    const most = input.allowConflicts ? crowd.most : (event.settings.capacity ?? 0)
    const seats = 1 + notAmong(others, userIds).length
    return isOwn ? found.place !== null : hasSameHosts(hostIds(found), userIds) && most - crowd.taken >= seats
  }
  return shared.every(isAsItWas)
    ? new Map(shared.map((date) => [date.start, loaded.get(date.shared!.event.id)!]))
    : null
}

/** Picks the hosts and the dates, and looks again until nothing they go by can have changed since. */
async function settle(
  draft: Draft,
  slot: WantedSlot,
  datesIn: (timeZone: string) => number[]
): Promise<{ plan: Plan; joined: Map<number, LoadedEvent> }> {
  const { settings } = slot.opened.row
  let before = new Set<string>()
  for (let looks = 1; looks <= mostLooks; looks += 1) {
    const known = new Set(draft.numbers.keys())
    const plan = await look(draft, slot, datesIn, { looks, before })
    const toMake = plan.dates.filter(({ refusal, shared }) => refusal === null && !shared)
    before = new Set(plan.hosts.map(({ userId }) => userId))
    const unread = toMake.length === 0 ? [] : [...before].filter((userId) => !known.has(userId))
    const busy = toMake.map(({ start, end }) => withBreaks(start, end, settings))
    if (unread.length === 0 && (await endInTheWay(draft, plan.hosts, busy))) {
      const joined = await loadJoined(draft.engine, plan, slot)
      if (joined) {
        return { plan, joined }
      }
    }
    await readNumbers(draft, unread)
  }
  throw new SchedulingError("CONFLICT", "Too many people are booking this at once. Try again.")
}

/** Puts the dates that are new on the calendar, as a series of their own. */
function makeDates(draft: Draft, slot: WantedSlot, { hosts, timeZone, dates }: Plan): LoadedEvent[] {
  const { engine } = draft
  const { row } = slot.opened
  const { durationMinutes, description } = row.settings
  const starts = dates.filter(({ refusal, shared }) => refusal === null && !shared).map(({ start }) => start)
  if (starts.length === 0) {
    return []
  }
  const { series, planned } = planSeries(engine, {
    orgId: row.orgId,
    eventTypeId: row.id,
    title: row.title,
    description,
    timeZone,
    bookedAsWhole: false,
    settings: { ...settingsOf(row.settings), durationMinutes },
    data: null,
    createdBy: null,
    recurrence: ruleOf(slot),
    startTime: slot.startTime
  })
  const made = addSeries(
    draft,
    {
      series: { ...series, firstStartTime: new Date(starts[0]!), lastStartTime: new Date(starts.at(-1)!) },
      planned: planned.filter(({ startTime }) => starts.includes(startTime.getTime()))
    },
    hosts.map(({ userId }) => userId)
  )
  logSeries(draft, made.loaded.series, "created")
  giveTurns(draft, hosts)
  return made.dates
}

/**
 * Books an appointment as many times over as someone asks, with the same hosts on every date. Someone keeps the dates
 * they have already, and joins the events that are there when those have seats.
 */
export async function bookDates(
  engine: Engine,
  slot: WantedSlot,
  readFirst: () => Promise<LoadedBooking | null>
): Promise<{ loaded: LoadedBooking; overlaps: Overlap[] }> {
  const { opened, wanted, input, others, isForPerson } = slot
  const datesIn = datesByZone(slot)
  let isRetry = false
  return makeChange(
    engine,
    async (draft) => {
      const again = isRetry ? await readFirst() : null
      isRetry = true
      if (again) {
        return { loaded: again, overlaps: [] }
      }
      if (!isOpenNow(opened, engine.now) || slot.startTime <= engine.now) {
        refuse({ code: "CLOSED", message: "That time can't be booked now." })
      }
      const hosting = opened.hosts.map(({ userId }) => userId)
      await readNumbers(
        draft,
        [wanted.booker.userId, ...others, ...(hosting.length <= fewHosts ? hosting : [])].filter(isPresent)
      )
      const { plan, joined } = await settle(draft, slot, datesIn)
      const made = new Map(makeDates(draft, slot, plan).map((one) => [one.event.startTime.getTime(), one]))
      const kept = plan.dates.filter(({ refusal }) => refusal === null)
      const own = kept.filter(({ isOwn }) => isOwn).map(({ start }) => joined.get(start)!)
      const answered = await answerInvited(draft, own.filter(isBooked), wanted)
      const toBook = kept.filter(({ isOwn }) => !isOwn)
      if (toBook.length === 0) {
        return { loaded: answered[0] ?? (await joinPlaces(draft, own.slice(0, 1), wanted)), overlaps: [] }
      }
      const booked = placeBooker(
        draft,
        toBook.map(({ start }) => {
          const isNew = made.has(start)
          const loaded = (made.get(start) ?? joined.get(start))!
          // A host who books for someone else has agreed by doing that.
          return { loaded, isNew, isRequest: loaded.event.settings.requiresConfirmation && !isForPerson }
        }),
        wanted
      )
      const placeOf = await readThere(
        engine,
        toBook.flatMap(({ shared }) => (shared ? [shared.event.id] : [])),
        slot
      )
      const along = placeOthers(draft, booked, slot, placeOf)
      booked.forEach(({ event }) => setTimer(draft, event))
      const directory = await readDirectory(engine, unique(booked.flatMap(hostIds)))
      const placings = Array.from(made.values(), ({ event }) => ({
        event,
        time: { start: event.startTime.getTime(), end: event.endTime.getTime() }
      }))
      return {
        loaded: sendNew(draft, booked, directory, along),
        overlaps: input.allowConflicts ? await readOverlaps(engine, placings, plan.hosts) : []
      }
    },
    whoBooks(engine, isForPerson)
  )
}
