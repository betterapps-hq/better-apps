// Booking an appointment several times over, with the same hosts on every date.
import {
  anywhere,
  canHostAt,
  hasSlotAt,
  readDays,
  readOverlaps,
  readPlaces,
  teamAt,
  withBreaks,
  type Asking,
  type Bookable
} from "./availability.js"
import { placeBooker, refuseDates, sendNew, whoBooks } from "./booker.js"
import { logSeries, type Draft } from "./change.js"
import { findIn, isPresent, once, unique, type Engine } from "./engine.js"
import { refuseInput, SchedulingError } from "./errors.js"
import { isOpenNow, readHosts } from "./eventTypes.js"
import { readFree } from "./freeTimes.js"
import { bookableAs, readHostDays, whereaboutsOf } from "./getAvailability.js"
import { byTurn, everyoneIn, teamOf, withHost, type Team } from "./hosting.js"
import { answerInvited, joinPlaces } from "./joinEvent.js"
import { as, isBooked, loadAround, readDirectory, type LoadedBooking, type LoadedEvent } from "./load.js"
import { asPicked, localTimeAt, minute } from "./localTime.js"
import { makeChange } from "./makeChange.js"
import { refuse, type Refusal } from "./notice.js"
import { readNumbers } from "./numbers.js"
import { pickForDates } from "./pickForDates.js"
import { giveTurns, hostIds } from "./places.js"
import { isWithin, overlaps, type Range } from "./ranges.js"
import type { Overlap } from "./records.js"
import { plannedDates, withEnd } from "./recurrence.js"
import { endInTheWay } from "./requests.js"
import { issuesOf, type InTheWay } from "./resourceDays.js"
import { eventModel, type EventRow } from "./schema.js"
import { findShared, hasSame, isInWindow, isStillWanted, roomIn, type Shared } from "./seats.js"
import { addSeries, planSeries } from "./series.js"
import { overlapsOfResources } from "./settleResources.js"
import {
  fewHosts,
  notAmong,
  patientLooks,
  placeOthers,
  readThere,
  settingsOf,
  type PickedHost,
  type PlaceOf,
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
  /** The resources that a new one can't have. */
  inTheWay: readonly InTheWay[]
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
    const planned = plannedDates(repeat, { most: slot.input.recurrenceCount ?? 1 }).map((date) =>
      asPicked(date.startTime, startTime, timeZone).getTime()
    )
    const dates = planned[0] === startTime.getTime() ? planned : []
    known.set(timeZone, dates)
    return dates
  }
}

/** How often this booking looked for hosts, over all its tries, and whom it picked last. */
type Rush = { looks: number; before: ReadonlySet<string> }

/** Everyone in a team in the order of their turns. */
function lineUp(team: Team<PickedHost>, { looks, before }: Rush): Team<PickedHost> {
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

const isOpen = ({ refusal }: PlannedDate) => refusal === null
const countOpen = ({ dates }: Plan) => dates.filter(isOpen).length

/** What a team can do on the dates that someone wants, as it was read for one try at booking them. */
type Outlook = {
  bookable: Bookable
  /** The first host's time of day counts, so each time zone among them has dates of its own. */
  zones: string[]
  zoneOf: (host: PickedHost) => string
  asking: (start: number) => Asking
  /** Why the first date isn't open, or `null` when it is. */
  whyNotFirst: Refusal | null
  /** Whether slots start then, also when they're taken. */
  isSlot: boolean
  /** Whether someone who comes along is free. */
  isFree: (userId: string, time: Range) => boolean
}

async function readOutlook(
  { engine, resources: known }: Draft,
  slot: WantedSlot,
  datesIn: (timeZone: string) => number[]
): Promise<{ team: Team<PickedHost>; outlook: Outlook; whole: Range }> {
  const { opened, wanted, hostId, resourceIds, isByStaff, isOver, attendeeIds } = slot
  const { row } = opened
  const first = slot.startTime.getTime()
  const length = row.settings.durationMinutes * minute
  const time = { start: first, end: first + length }
  const hosts = await readHostDays(engine, { orgId: row.orgId, hosts: await readHosts(engine, [row.id]) }, time)
  const everyone = teamOf(row.settings.availabilityMethod, hosts)
  const team = hostId === undefined ? everyone : withHost(everyone, hostId)
  const zoneOf = ({ schedule }: PickedHost) => schedule?.timeZone ?? wanted.booker.timeZone ?? "UTC"
  const leaders = team.fixed.length > 0 ? team.fixed.slice(0, 1) : (team.groups[0] ?? [])
  const zones = unique(leaders.map(zoneOf)).filter((timeZone) => datesIn(timeZone).length > 0)
  if (leaders.length > 0 && zones.length === 0) {
    refuseInput("The `startTime` has to be on one of the days that this repeats on.", ["startTime"])
  }
  // Only the first date has to be within the days that can be booked.
  const later: Asking = { now: engine.now, isStaff: true }
  const asking = (start: number) => (start === first ? { now: engine.now, isStaff: isByStaff } : later)
  const whole = { start: first, end: Math.max(first, ...zones.map((timeZone) => datesIn(timeZone).at(-1)!)) + length }
  const whereabouts = whereaboutsOf(opened, resourceIds)
  const [freeOf, placesOf] = await Promise.all([
    readFree(engine, attendeeIds, whole),
    isOver ? () => anywhere : readPlaces(engine, [whereabouts], whole, known)
  ])
  const bookable = bookableAs(row, placesOf(whereabouts))
  return {
    team,
    whole,
    outlook: {
      bookable,
      zones,
      zoneOf,
      asking,
      whyNotFirst: isOver ? null : teamAt(bookable, team, first, asking(first)).whyNotOpen(),
      isSlot: hasSlotAt(bookable, team, first, asking(first)),
      isFree: (userId, time) => isWithin(freeOf(userId), time)
    }
  }
}

/** What's there on the dates already, for an event type that several people can book. */
type There = {
  shared: readonly Shared[]
  /** The ones that whoever books has a place in, or was invited to. */
  own: readonly Shared[]
  /** The ones of those where they still have to answer. */
  unanswered: ReadonlySet<string | null>
  placeOf: PlaceOf
}

async function readWhatsThere(
  engine: Engine,
  slot: WantedSlot,
  starts: readonly number[],
  { asking }: Outlook
): Promise<There> {
  const { row } = slot.opened
  const { resourceIds } = slot.input
  const found = row.settings.capacity === null ? [] : await findShared(engine, [row.id], { starts }, { resourceIds })
  const shared = found.filter((one) => isInWindow(one, asking(one.event.startTime.getTime())))
  const places = await slot.readOwn(shared.map(({ event }) => event))
  const own = shared.filter(({ event }) => places.some(({ eventId }) => eventId === event.id))
  const eventIds = own.map(({ event }) => event.id)
  const unanswered = new Set(places.filter(({ status }) => status === "invited").map(({ eventId }) => eventId))
  return { shared, own, unanswered, placeOf: await readThere(engine, eventIds, slot) }
}

/** Picks the hosts of a team who can take the most dates, and says for each date what becomes of it. */
function planWith(
  slot: WantedSlot,
  team: Team<PickedHost>,
  datesIn: (timeZone: string) => number[],
  outlook: Outlook,
  { shared, own, unanswered, placeOf }: There,
  /** The most people in one event, which a host can go up to. */
  peoplePerEvent: number
): Plan | null {
  const { opened, input, isOver, others, attendeeIds } = slot
  const { settings } = opened.row
  const { allowConflicts = false } = input
  const { bookable, zones, zoneOf, asking, whyNotFirst, isFree } = outlook
  const first = slot.startTime.getTime()
  const length = settings.durationMinutes * minute
  const at = (some: readonly Shared[], start: number) => some.filter(({ event }) => event.startTime.getTime() === start)

  const known = new Map<PickedHost, Map<number, boolean>>()
  const canHost = (host: PickedHost, start: number) => {
    const theirs = known.get(host) ?? new Map<number, boolean>()
    known.set(host, theirs)
    const before = theirs.get(start)
    const can = before ?? (!(start === first && whyNotFirst) && canHostAt(bookable, host, start, asking(start)))
    theirs.set(start, can)
    return can
  }
  const canBeOver = (host: PickedHost) => host.isMember && isOver?.(host) === true

  const areFree = (userIds: readonly string[], time: Range) => userIds.every((userId) => isFree(userId, time))
  // A host can let people in past the seats, rather than host two at once.
  const fits = (one: Shared, seats: number) => (allowConflicts ? one.room : one.seats) >= seats
  const mostSeats = allowConflicts ? peoplePerEvent : (settings.capacity ?? Infinity)

  /** Why someone can't keep the date they have, or get their place where they were invited. */
  const whyNotOwn = (one: Shared, time: Range): Refusal | null => {
    const along = notAmong(others, one.hostIds)
    if (!along.every((userId) => placeOf(userId, one.event.id))) {
      return hasPlace
    }
    const invited = along.filter((userId) => placeOf(userId, one.event.id)?.place.status === "invited")
    const seats = invited.length + Number(unanswered.has(one.event.id))
    const refusal = areFree(invited, time) ? null : isBusy
    return seats > 0 && !fits(one, seats) ? isFull : refusal
  }

  const planOf = (hosts: PickedHost[]): Plan => {
    const timeZone = zoneOf(hosts[0]!)
    const userIds = hosts.map(({ userId }) => userId)
    const along = notAmong(attendeeIds, userIds)
    const seats = 1 + notAmong(others, userIds).length
    let last: Range | null = null
    const dates = datesIn(timeZone).map((start): PlannedDate => {
      const time = { start, end: start + length }
      const [has] = at(own, start)
      if (has) {
        const taken = { start, end: has.event.endTime.getTime() }
        return { ...taken, refusal: whyNotOwn(has, taken), shared: has, isOwn: true, inTheWay: [] }
      }
      const theirs = at(shared, start).filter((one) => hasSame(one.hostIds, userIds))
      const joined = theirs.find((one) => one.seats >= seats) ?? theirs.find((one) => fits(one, seats))
      if (joined) {
        const taken = { start, end: joined.event.endTime.getTime() }
        const refusal = areFree(along, taken) ? null : isBusy
        return { ...taken, refusal, shared: joined, isOwn: false, inTheWay: [] }
      }
      const busy = withBreaks(time.start, time.end, settings)
      const canAll = hosts.every((host) => canHost(host, start) || canBeOver(host))
      const refusals = [
        theirs.length > 0 ? isFull : null,
        mostSeats < seats ? isTooMany : null,
        canAll && !(last && overlaps(last, busy)) ? null : isTaken,
        areFree(along, time) ? null : isBusy
      ]
      const refusal = refusals.find(isPresent) ?? null
      last = refusal ? last : busy
      const inTheWay = refusal === isTaken ? bookable.places.inTheWay(time) : []
      return { ...time, refusal, shared: null, isOwn: false, inTheWay }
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
    yield* joining(at(shared, first))
    for (const isPicked of isOver ? [() => true, canBeOver] : [() => true]) {
      // Whoever goes first in a time zone is picked for the dates that it has.
      const picks = zones.flatMap((timeZone) => {
        const groups = team.groups.map((group, index) =>
          group.filter((host) => isPicked(host) && (index > 0 || team.fixed.length > 0 || zoneOf(host) === timeZone))
        )
        const dates = datesIn(timeZone).filter((start) => at(own, start).length === 0)
        return [pickForDates({ fixed: team.fixed, groups }, dates, canHost)].filter(isPresent)
      })
      const line = team.groups[0] ?? []
      yield* picks.sort((a, b) => line.indexOf(a[0]!) - line.indexOf(b[0]!))
    }
    yield* joining(shared)
  }

  let best: Plan | null = null
  for (const hosts of candidates()) {
    const plan = planOf(hosts)
    if (!best || countOpen(plan) > countOpen(best)) {
      best = plan
    }
    if (best.dates.every(isOpen)) {
      break
    }
  }
  return best
}

/** Refuses what someone asked for when some of the dates can't be booked, unless they'd leave those out. */
function requireDates(engine: Engine, { input }: WantedSlot, plan: Plan | null): Plan {
  if (!plan) {
    return refuse(isTaken)
  }
  const refused = plan.dates.filter((date) => !isOpen(date))
  const isAll = refused.length === plan.dates.length
  if (refused.length > 0 && (!input.skipTaken || isAll)) {
    refuseDates(
      engine,
      refused.flatMap(({ start, refusal, inTheWay }) => {
        const date = new Date(start).toISOString()
        return inTheWay.length === 0
          ? [{ path: [date], refusal: refusal! }]
          : issuesOf(date, inTheWay).map(({ path, message }) => ({ path, refusal: { ...isTaken, message } }))
      }),
      isAll
    )
  }
  return plan
}

/** How many hosts are looked at first. Their whole calendars are read, so it's more only when these can't. */
const firstInLine = 4

/**
 * Finds the hosts who can take the most dates. The first in line come first, and usually one of them can take them all.
 * What the hosts have on is read once, and again for whoever was picked, after their number.
 */
function lookFor(draft: Draft, slot: WantedSlot, datesIn: (timeZone: string) => number[], rush: Rush) {
  const { engine } = draft
  const read = once(async () => readOutlook(draft, slot, datesIn))
  /** Whose days were read, and whether that was after their number. */
  const isCurrent = new Map<PickedHost, boolean>()

  const readDaysOf = async (hosts: readonly PickedHost[], whole: Range) => {
    const unread = hosts.filter(
      (host) => !isCurrent.has(host) || (!isCurrent.get(host) && draft.numbers.has(host.userId))
    )
    if (unread.length === 0) {
      return
    }
    const known = new Set(draft.numbers.keys())
    const userIds = unread.map(({ userId }) => userId)
    const daysOf = await readDays(engine, userIds, whole)
    for (const host of unread) {
      Object.assign(host, daysOf(host.userId))
      isCurrent.set(host, known.has(host.userId))
    }
  }

  /** What becomes of each date, or why the first one can't be booked at all. */
  const look = async (): Promise<{ plan: Plan | null; whyNot: Refusal | null }> => {
    const { team, outlook, whole } = await read()
    const { zones, whyNotFirst, isSlot } = outlook
    const starts = unique(zones.flatMap(datesIn)).sort((a, b) => a - b)
    const readShared = async () => readWhatsThere(engine, slot, starts, outlook)
    rush.looks += 1
    const line = lineUp(team, rush)
    const longest = Math.max(1, ...line.groups.map(({ length }) => length))
    let there = await readShared()
    for (let most = Math.ceil(firstInLine / Math.max(1, line.groups.length)); ; most *= 4) {
      // Whoever hosts what's there goes before the others.
      const hosting = new Set(there.shared.flatMap(({ hostIds: userIds }) => userIds))
      const some = {
        fixed: line.fixed,
        groups: line.groups.map((group) => group.filter(({ userId }, index) => index < most || hosting.has(userId)))
      }
      await readDaysOf(everyoneIn(some), whole)
      // Read after the hosts' days, so an event that someone else makes in between is one to join.
      there = await readShared()
      const isThereFirst = there.shared.some(({ event }) => event.startTime.getTime() === slot.startTime.getTime())
      // Others can have it already. A time that no slot starts at can't be booked, whatever the other dates are.
      if (whyNotFirst && !isThereFirst && (whyNotFirst.code === "CLOSED" || !isSlot)) {
        return { plan: null, whyNot: whyNotFirst }
      }
      const plan = planWith(slot, some, datesIn, outlook, there, engine.config.limits.peoplePerEvent)
      if (most >= longest || plan?.dates.every(isOpen)) {
        return { plan, whyNot: null }
      }
    }
  }
  return { look, isCurrent: (host: PickedHost) => isCurrent.get(host) === true }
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
    // They keep a place they have already, whoever hosts it.
    const wanted = { hostIds: isOwn ? undefined : userIds, resourceIds: input.resourceIds }
    if (!found || !isStillWanted(found, start, wanted)) {
      return false
    }
    const seats = 1 + notAmong(others, userIds).length
    return isOwn ? found.place !== null : roomIn(found, input.allowConflicts === true) >= seats
  }
  return shared.every(isAsItWas)
    ? new Map(shared.map((date) => [date.start, loaded.get(date.shared!.event.id)!]))
    : null
}

/** Picks the hosts and the dates, and looks again until nothing they go by can have changed since. */
async function settle(
  draft: Draft,
  slot: WantedSlot,
  datesIn: (timeZone: string) => number[],
  rush: Rush
): Promise<{ plan: Plan; joined: Map<number, LoadedEvent> }> {
  const { settings } = slot.opened.row
  let looking = lookFor(draft, slot, datesIn, rush)
  /** For when something changed since, so nothing that was read counts. */
  const startOver = () => {
    draft.resources.rows.clear()
    draft.resources.days.clear()
    looking = lookFor(draft, slot, datesIn, rush)
  }
  let isCertain = settings.capacity === null
  for (let looks = 1; looks <= mostLooks; looks += 1) {
    const { plan: found, whyNot } = await looking.look()
    // When a host changes a class between two of these reads, its time looks taken, with nothing there to join. So that's
    // only an answer when it's so the next time as well.
    if (!isCertain && !found?.dates.every(({ refusal }) => refusal === null || refusal === isFull)) {
      isCertain = true
      startOver()
      continue
    }
    const plan = whyNot ? refuse(whyNot) : requireDates(draft.engine, slot, found)
    const toMake = plan.dates.filter(({ refusal, shared }) => refusal === null && !shared)
    const busy = toMake.map(({ start, end }) => withBreaks(start, end, settings))
    rush.before = new Set(plan.hosts.map(({ userId }) => userId))
    if (toMake.length === 0 || plan.hosts.every(looking.isCurrent)) {
      const joined = (await endInTheWay(draft, plan.hosts, busy)) ? await loadJoined(draft.engine, plan, slot) : null
      if (joined) {
        return { plan, joined }
      }
      startOver()
    }
    await readNumbers(draft, [...rush.before])
  }
  throw new SchedulingError("CONFLICT", "Too many people are booking this at once. Try again.")
}

/** Puts the dates that are new on the calendar, as a series of their own. */
async function makeDates(draft: Draft, slot: WantedSlot, { hosts, timeZone, dates }: Plan): Promise<LoadedEvent[]> {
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
  const made = await addSeries(
    draft,
    {
      series: { ...series, firstStartTime: new Date(starts[0]!), lastStartTime: new Date(starts.at(-1)!) },
      planned: planned.filter(({ startTime }) => starts.includes(startTime.getTime()))
    },
    { hostIds: hosts.map(({ userId }) => userId), resourceIds: slot.resourceIds }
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
  const lettingIn = { isByStaff: slot.isByStaff, allowConflicts: input.allowConflicts }
  const rush: Rush = { looks: 0, before: new Set() }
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
      const { plan, joined } = await settle(draft, slot, datesIn, rush)
      const made = new Map((await makeDates(draft, slot, plan)).map((one) => [one.event.startTime.getTime(), one]))
      const kept = plan.dates.filter(({ refusal }) => refusal === null)
      const own = kept.filter(({ isOwn }) => isOwn).map(({ start }) => joined.get(start)!)
      const answered = await answerInvited(draft, own.filter(isBooked), wanted, lettingIn)
      const placeOf = await readThere(
        engine,
        kept.flatMap(({ shared }) => (shared ? [shared.event.id] : [])),
        slot
      )
      for (const userId of others) {
        const theirs = own.flatMap((loaded) => {
          const placed = placeOf(userId, loaded.event.id)
          return placed ? [as(loaded, placed)] : []
        })
        await answerInvited(draft, theirs, { additionalFields: null }, lettingIn)
      }
      const toBook = kept.filter(({ isOwn }) => !isOwn)
      if (toBook.length === 0) {
        return { loaded: answered[0] ?? (await joinPlaces(draft, own.slice(0, 1), wanted, lettingIn)), overlaps: [] }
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
      const along = placeOthers(draft, booked, slot, placeOf)
      booked.forEach((date) => setTimer(draft, date))
      const directory = await readDirectory(engine, unique(booked.flatMap(hostIds)))
      const placings = Array.from(made.values(), ({ event }) => ({
        event,
        time: { start: event.startTime.getTime(), end: event.endTime.getTime() }
      }))
      const loaded = sendNew(draft, booked, directory, along)
      const overlaps = input.allowConflicts ? await readOverlaps(engine, placings, plan.hosts) : []
      return { loaded, overlaps: [...overlaps, ...(await overlapsOfResources(draft, input.allowConflicts))] }
    },
    whoBooks(engine, isForPerson)
  )
}
