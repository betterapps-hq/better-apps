// Booking a time: an open slot, or a seat in an event that someone else booked at that time.
import { anywhere, readOverlaps, readPlaces, teamAt, type Host } from "./availability.js"
import { bookDates } from "./bookDates.js"
import {
  answerWith,
  findFirst,
  fingerprint,
  placeBooker,
  sendNew,
  whoBooks,
  type Booked,
  type BookInput
} from "./booker.js"
import { type Draft } from "./change.js"
import type { Config } from "./config.js"
import { engineOf, isPresent, type Context, type Engine } from "./engine.js"
import { SchedulingError } from "./errors.js"
import { readHosts, requireOpen, type OpenEventType } from "./eventTypes.js"
import { freeRanges } from "./freeTimes.js"
import { bookableAs, readHostDays, whereaboutsOf } from "./getAvailability.js"
import { alwaysIn, sizeOf, teamOf, withHost } from "./hosting.js"
import { joinEvent, joinPlaces } from "./joinEvent.js"
import { joinSeries } from "./joinSeries.js"
import { as, readDirectory, type LoadedBooking, type LoadedEvent, type ReadOwn } from "./load.js"
import { minute } from "./localTime.js"
import { makeChange } from "./makeChange.js"
import { addEvent } from "./newEvent.js"
import { refuse, type Refusal } from "./notice.js"
import { readNumbers } from "./numbers.js"
import { giveTurns, hostIds } from "./places.js"
import { isWithin } from "./ranges.js"
import type { Overlap } from "./records.js"
import { findShared, isInWindow, loadShared, roomIn, type Shared, type Wanted } from "./seats.js"
import { overlapsOfResources, refuseTaken } from "./settleResources.js"
import {
  likelyHosts,
  notAmong,
  patientLooks,
  placeOthers,
  readSlot,
  readThere,
  settingsOf,
  type PickedHost
} from "./slot.js"
import { setTimer } from "./timers.js"

type Picking = {
  startTime: Date
  isByStaff: boolean
  hostId: string | undefined
  /** What it uses, such as a room. */
  resourceIds: readonly string[]
  /** Who can be booked over a conflict. Nobody, without `allowConflicts`. */
  isOver: ((host: Pick<Host, "userId">) => boolean) | null
  /** How often this booking looked at who can host it, over all its tries. */
  looks: number
}

/**
 * Picks who hosts a booking. Everything that decides it is read after the numbers of whoever is picked, so a booking
 * that lands in between can't be missed. With many hosts they're picked first, and looked at again. When a lot of people
 * book at once, whose turn it is changes with every look. Then each takes one of the first few in line, and stays with
 * them, or they'd all go for the same host and only one of them would get through at a time.
 */
async function readPicked(draft: Draft, eventType: OpenEventType, picking: Picking): Promise<PickedHost[]> {
  const { row, hosts: opened } = eventType
  const { startTime, isByStaff, hostId, resourceIds, isOver } = picking
  const { engine } = draft
  const start = startTime.getTime()
  const time = { start, end: start + row.settings.durationMinutes * minute }
  const asking = { now: engine.now, isStaff: isByStaff }
  await readNumbers(
    draft,
    likelyHosts(eventType, hostId).filter((userId) => !draft.numbers.has(userId))
  )
  const whereabouts = whereaboutsOf(eventType, resourceIds)
  const readingPlaces = isOver ? null : readPlaces(engine, [whereabouts], time, draft.resources)
  let places = anywhere
  const refuseTime = (refusal: Refusal): never => {
    const inTheWay = refusal.code === "TAKEN" ? places.inTheWay(time) : []
    return inTheWay.length > 0 ? refuseTaken([{ date: startTime.toISOString(), inTheWay }]) : refuse(refusal)
  }
  let before = new Set<string>()
  for (;;) {
    const known = new Set(draft.numbers.keys())
    picking.looks += 1
    const rush = Math.max(0, picking.looks - patientLooks)
    const hosting = { orgId: row.orgId, hosts: opened, readAgain: async () => readHosts(engine, [row.id]) }
    const [hosts, placesOf] = await Promise.all([readHostDays(engine, hosting, time, { draft }), readingPlaces])
    places = placesOf?.(whereabouts) ?? anywhere
    const bookable = bookableAs(row, places)
    const everyone = teamOf(row.settings.availabilityMethod, hosts)
    const team = hostId === undefined ? everyone : withHost(everyone, hostId)
    const then = teamAt(bookable, team, start, asking)
    const refusal = isOver ? null : then.whyNotOpen()
    if (refusal) {
      refuseTime(refusal)
    }
    const picked =
      sizeOf(team) === 0
        ? null
        : then.pick({ isOver: isOver ?? undefined, among: 2 ** rush, ...(rush > 0 ? { before } : {}) })
    if (!picked) {
      return refuseTime({ code: "TAKEN", message: "That time isn't open. Pick another one." })
    }
    const others = picked.map(({ userId }) => userId).filter((userId) => !known.has(userId))
    if (others.length === 0) {
      return picked
    }
    before = new Set(picked.map(({ userId }) => userId))
    await readNumbers(draft, others)
  }
}

type Seating = {
  startTime: Date
  isByStaff: boolean
  /** The host and the resources it has to have, when whoever books says so. */
  wanted: Wanted
  /** The people who come along. */
  others: readonly string[]
  /** Finds the place that whoever it's for has already. */
  readOwn: ReadOwn
}

/** Finds the events of an event type that someone else booked at a time, and that can still be booked. */
async function findAt(
  engine: Engine,
  { row }: OpenEventType,
  { startTime, isByStaff, wanted }: Seating
): Promise<Shared[]> {
  if (row.settings.capacity === null) {
    return []
  }
  const start = startTime.getTime()
  const found = await findShared(engine, [row.id], { start, end: start + 1 }, wanted)
  return found.filter((one) => isInWindow(one, { now: engine.now, isStaff: isByStaff }))
}

/**
 * Loads the first of some events with enough seats, or the one that whoever books is in already. What says how many it
 * has left is read again, after the event's own number.
 */
async function pickSeat(
  engine: Engine,
  found: readonly Shared[],
  { others, wanted, readOwn }: Seating,
  /** Whether a host or manager lets them in when it's full. */
  isOver: boolean
): Promise<LoadedEvent | null> {
  // One for whoever books, and one for each person who comes along and doesn't host it.
  const seatsIn = (hosts: readonly string[]) => 1 + notAmong(others, hosts).length
  const own = await readOwn(found.map(({ event }) => event))
  const theirs = found.filter(({ event }) => own.some(({ eventId }) => eventId === event.id))
  const open = found.filter((one) => (isOver ? one.room : one.seats) >= seatsIn(one.hostIds))
  // Someone who hosts one of these can't come to another one.
  const hosting = others.filter((userId) => found.some(({ hostIds }) => hostIds.includes(userId)))
  const isFor = (one: Shared) => notAmong(hosting, one.hostIds).length === 0
  for (const one of [...theirs, ...open.filter(isFor), ...open.filter((one) => !isFor(one))]) {
    // One after the other, since the first is nearly always the one.
    const loaded = await loadShared(engine, one, wanted, readOwn)
    if (loaded && (loaded.place || roomIn(loaded, isOver) >= seatsIn(hostIds(loaded)))) {
      return loaded
    }
  }
  return null
}

async function bookSlot(
  engine: Engine,
  asked: BookInput & { eventTypeId: string; startTime: Date },
  { readFirst, request }: { readFirst: () => Promise<LoadedBooking | null>; request: string | null }
): Promise<{ loaded: LoadedBooking; overlaps: Overlap[] }> {
  const slot = await readSlot(engine, asked, request)
  const { opened, input, wanted, startTime, isByStaff, isForPerson, hostId, resourceIds, isOver, attendeeIds } = slot
  const { others, readOwn } = slot
  if ((input.recurrenceCount ?? 1) > 1) {
    return bookDates(engine, slot, readFirst)
  }
  const { row } = opened
  const { booker } = wanted
  const { allowConflicts = false } = input
  const start = startTime.getTime()
  const time = { start, end: start + row.settings.durationMinutes * minute }
  const { capacity } = row.settings
  const team = teamOf(row.settings.availabilityMethod, opened.hosts)
  const always = alwaysIn(hostId === undefined ? team : withHost(team, hostId)).map(({ userId }) => userId)
  const asksFor: Wanted = { hostId, resourceIds: input.resourceIds }
  const seating: Seating = { startTime, isByStaff, wanted: asksFor, others, readOwn }
  const picking: Picking = { startTime, isByStaff, hostId, resourceIds, isOver, looks: 0 }

  /** Finds an event to join, or picks hosts for a new one. */
  const findPlace = async (draft: Draft): Promise<{ joined: LoadedEvent } | { hosts: PickedHost[] }> => {
    // With seats, it's more likely to be an event that's there. Then its hosts don't change.
    const hosting = capacity === null ? likelyHosts(opened, hostId) : []
    const [found] = await Promise.all([
      findAt(engine, opened, seating),
      readNumbers(draft, [booker.userId, ...others, ...hosting].filter(isPresent))
    ])
    const joined = await pickSeat(engine, found, seating, false)
    if (joined) {
      return { joined }
    }
    // An event that's there already keeps its own seats, also when its event type has fewer now.
    const along = notAmong(others, always).length
    if (capacity !== null && capacity <= along) {
      // A host can let in more people than it has seats for, into what's there before anything new.
      const over = allowConflicts ? await pickSeat(engine, found, seating, true) : null
      if (over) {
        return { joined: over }
      }
      if (!allowConflicts || engine.config.limits.peoplePerEvent <= along) {
        refuse({ code: "FULL", message: "That's more people than fit." })
      }
    }
    try {
      // With a full event at that time, a host lets them into that one rather than have two at once.
      picking.isOver = found.length === 0 ? isOver : null
      return { hosts: await readPicked(draft, opened, picking) }
    } catch (error) {
      const isTaken = error instanceof SchedulingError && error.code === "TAKEN"
      // Someone else can have booked it since, which leaves seats to join. And a host can let people in past them.
      const late = isTaken ? await findAt(engine, opened, seating) : []
      if (late.length === 0) {
        throw error
      }
      const after = await pickSeat(engine, late, seating, allowConflicts)
      return after ? { joined: after } : refuse({ code: "FULL", message: "That time is full. Pick another one." })
    }
  }

  let isRetry = false
  return makeChange(
    engine,
    async (draft) => {
      // Sent twice at once, the other one can be what got there first.
      const again = isRetry ? await readFirst() : null
      isRetry = true
      if (again) {
        return { loaded: again, overlaps: [] }
      }
      requireOpen(opened, startTime, engine.now)
      const place = await findPlace(draft)
      const joined = "joined" in place ? place.joined : null
      // Read after the event's own number, so nobody can be invited in between.
      // A host can have made the event longer than its event type says.
      const taken = joined ? { start: joined.event.startTime.getTime(), end: joined.event.endTime.getTime() } : time
      const requireFree = async (userIds: readonly string[]) => {
        if (userIds.length > 0 && !isWithin(await freeRanges(engine, userIds, taken, draft), taken)) {
          refuse({ code: "TAKEN", message: "Someone who comes along isn't free then. Pick another time." })
        }
      }
      const readOthers = await readThere(engine, joined ? [joined.event.id] : [], slot)
      const placeOf = (userId: string) => (joined ? readOthers(userId, joined.event.id) : undefined)
      if (joined?.place) {
        const along = notAmong(others, hostIds(joined))
        if (!along.every((userId) => placeOf(userId) !== undefined)) {
          const message = "Whoever this is for has a place then already. Invite the others to that event instead."
          refuse({ code: "CONFLICT", message })
        }
        const invited = along.filter((userId) => placeOf(userId)?.place.status === "invited")
        await requireFree(invited)
        const loaded = await joinPlaces(draft, [joined], wanted, { isByStaff, allowConflicts })
        for (const placed of invited.map(placeOf).filter(isPresent)) {
          const one = as(joined, placed)
          await joinPlaces(draft, [one], { additionalFields: null }, { isByStaff, allowConflicts })
        }
        return { loaded, overlaps: [] }
      }
      // A host of the event that's there has it on already.
      await requireFree(joined ? notAmong(attendeeIds, hostIds(joined)) : attendeeIds)
      const hosts = "hosts" in place ? place.hosts : []
      const event =
        joined ??
        addEvent(
          draft,
          {
            orgId: row.orgId,
            eventTypeId: row.id,
            title: row.title,
            description: row.settings.description,
            startTime,
            endTime: new Date(time.end),
            timeZone: hosts[0]?.schedule?.timeZone ?? booker.timeZone ?? "UTC",
            settings: settingsOf(row.settings)
          },
          { hostIds: hosts.map(({ userId }) => userId), resourceIds }
        )
      // The ones who attend every time had a turn too, for when that changes.
      giveTurns(draft, [event], hosts)
      // A host who books for someone else has agreed by doing that.
      const isRequest = event.event.settings.requiresConfirmation && !isForPerson
      const [placed] = placeBooker(draft, [{ loaded: event, isNew: hosts.length > 0, isRequest }], wanted)
      const booked = placed!
      const attending = hostIds(booked)
      const directory = await readDirectory(engine, attending)
      const along = placeOthers(draft, [booked], slot, readOthers)
      setTimer(draft, booked)
      const loaded = sendNew(draft, [booked], directory, along)
      const isOverSomething = allowConflicts && hosts.length > 0
      const overlaps = isOverSomething ? await readOverlaps(engine, [{ event: booked.event, time }], hosts) : []
      return { loaded, overlaps: [...overlaps, ...(await overlapsOfResources(draft, allowConflicts))] }
    },
    whoBooks(engine, isForPerson)
  )
}

export async function book(config: Config, context: Context, asked: BookInput): Promise<Booked> {
  const engine = engineOf(config, context)
  const { eventId, eventTypeId, seriesId, startTime, person, idempotencyKey } = asked
  const isForPerson = person !== undefined
  const request = idempotencyKey === undefined ? null : await fingerprint(engine, asked)
  const readFirst = async () => (request && idempotencyKey ? findFirst(engine, idempotencyKey, request) : null)
  const first = await readFirst()
  if (first) {
    return answerWith(engine, first, { isForPerson })
  }
  const make = async () => {
    if (seriesId !== undefined) {
      return joinSeries(engine, { ...asked, seriesId }, { readFirst, request })
    }
    return eventTypeId !== undefined && startTime !== undefined
      ? bookSlot(engine, { ...asked, eventTypeId, startTime }, { readFirst, request })
      : joinEvent(engine, { ...asked, eventId: eventId ?? "" }, { readFirst, request })
  }
  const made = await make().catch(async (error: unknown) => {
    // The other one can also have the time already.
    const again = await readFirst()
    if (!again) {
      throw error
    }
    return { loaded: again, overlaps: [] }
  })
  return answerWith(engine, made.loaded, { isForPerson, overlaps: made.overlaps })
}
