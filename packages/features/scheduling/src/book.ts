// Booking a time: an open slot, or a seat in an event that someone else booked at that time.
import { checkAdditionalFields, keptAdditionalFields } from "./additionalFields.js"
import { placesOf } from "./alreadyIn.js"
import { teamAt, readOverlaps, withBreaks, type Host } from "./availability.js"
import {
  aboutNew,
  answerWith,
  findFirst,
  fingerprint,
  placeBooker,
  readBooker,
  whoBooks,
  type Booked,
  type BookInput,
  type NewBooking
} from "./booker.js"
import { logEvent, makeChange, send, type Draft } from "./change.js"
import type { Config } from "./config.js"
import { engineOf, isPresent, type Context, type Engine } from "./engine.js"
import { refuseInput, SchedulingError } from "./errors.js"
import { isOpenNow, isStaffOf, openEventType, readHosts, type OpenEventType } from "./eventTypes.js"
import { freeRanges } from "./freeTimes.js"
import { bookableAs, readHostDays, requireBooking } from "./getAvailability.js"
import { alwaysIn, sizeOf, teamOf, withHost } from "./hosting.js"
import { joinEvent, joinPlace, readOwnOf, sayYes } from "./joinEvent.js"
import {
  withBookings,
  as,
  readDirectory,
  type BookedEvent,
  type Directory,
  type LoadedBooking,
  type LoadedEvent,
  type Placed,
  type ReadOwn
} from "./load.js"
import { minute } from "./localTime.js"
import { addBooking, addEvent, toBooker } from "./newEvent.js"
import { refuse } from "./notice.js"
import { readNumbers } from "./numbers.js"
import { addPlace, giveTurns, hostIds } from "./places.js"
import { isWithin } from "./ranges.js"
import type { Overlap } from "./records.js"
import { endInTheWay } from "./requests.js"
import { requireAttendees, requireStaff, runHook } from "./rules.js"
import { type EventSettings, type EventTypeHostRow, type EventTypeSettings } from "./schema.js"
import { findShared, isInWindow, loadShared, type Shared } from "./seats.js"
import { setTimer } from "./timers.js"

/** What an event keeps of its event type's settings. */
function settingsOf({
  description: _,
  availabilityMethod: _method,
  durationMinutes: _length,
  isPaused: _paused,
  ...settings
}: EventTypeSettings) {
  return settings satisfies EventSettings
}

type PickedHost = Host & EventTypeHostRow

/** Up to this many hosts, all of their numbers are read before anyone is picked. */
const fewHosts = 2
/** A booking looks twice when nobody is in its way. After this many looks, it no longer waits for whose turn it is. */
const patientLooks = 4

type Picking = {
  startTime: Date
  isByStaff: boolean
  hostId: string | undefined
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
async function readPicked(
  draft: Draft,
  { row, hosts: opened }: OpenEventType,
  picking: Picking
): Promise<PickedHost[]> {
  const { startTime, isByStaff, hostId, isOver } = picking
  const { engine } = draft
  const start = startTime.getTime()
  const bookable = bookableAs(row)
  const time = { start, end: start + bookable.durationMinutes * minute }
  const asking = { now: engine.now, isStaff: isByStaff }
  if (opened.length <= fewHosts) {
    await readNumbers(
      draft,
      opened.map(({ userId }) => userId)
    )
  }
  let before = new Set<string>()
  for (;;) {
    const known = new Set(draft.numbers.keys())
    picking.looks += 1
    const rush = Math.max(0, picking.looks - patientLooks)
    const hosts = await readHostDays(engine, { orgId: row.orgId, hosts: await readHosts(engine, [row.id]) }, time)
    const everyone = teamOf(row.settings.availabilityMethod, hosts)
    const team = hostId === undefined ? everyone : withHost(everyone, hostId)
    const then = teamAt(bookable, team, start, asking)
    const refusal = isOver ? null : then.whyNotOpen()
    if (refusal) {
      refuse(refusal)
    }
    const picked =
      sizeOf(team) === 0
        ? null
        : then.pick({ isOver: isOver ?? undefined, among: 2 ** rush, ...(rush > 0 ? { before } : {}) })
    if (!picked) {
      return refuse({ code: "TAKEN", message: "That time isn't open. Pick another one." })
    }
    const others = picked.map(({ userId }) => userId).filter((userId) => !known.has(userId))
    if (others.length === 0 && (await endInTheWay(draft, picked, withBreaks(time.start, time.end, row.settings)))) {
      return picked
    }
    before = new Set(picked.map(({ userId }) => userId))
    await readNumbers(draft, others)
  }
}

/** Whose calendar a booking may go over: anyone's for a manager, and their own for a host. */
function whoseConflicts({ actor }: Engine, { isManager }: OpenEventType, { allowConflicts = false }: BookInput) {
  return allowConflicts ? ({ userId }: Pick<Host, "userId">) => isManager || userId === actor?.userId : null
}

type Seating = {
  startTime: Date
  isByStaff: boolean
  hostId: string | undefined
  /** The people who come along. */
  others: readonly string[]
  /** Finds the place that whoever it's for has already. */
  readOwn: ReadOwn
}

/** Finds the events of an event type that someone else booked at a time, and that can still be booked. */
async function findAt(
  engine: Engine,
  { row }: OpenEventType,
  { startTime, isByStaff, hostId }: Seating
): Promise<Shared[]> {
  if (row.settings.capacity === null) {
    return []
  }
  const start = startTime.getTime()
  const found = await findShared(engine, [row.id], { start, end: start + 1 })
  return found.filter(
    (one) =>
      (hostId === undefined || one.hostIds.includes(hostId)) && isInWindow(one, { now: engine.now, isStaff: isByStaff })
  )
}

/**
 * Loads the first of some events with enough seats, or the one that whoever books is in already. What says how many it
 * has left is read again, after the event's own number.
 */
async function pickSeat(
  engine: Engine,
  found: readonly Shared[],
  { others, readOwn }: Seating,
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
    const loaded = await loadShared(engine, one, readOwn)
    const { capacity } = loaded?.event.settings ?? {}
    const left = loaded ? (isOver ? loaded.crowd.most : (capacity ?? 0)) - loaded.crowd.taken : 0
    if (loaded && (loaded.place || left >= seatsIn(hostIds(loaded)))) {
      return loaded
    }
  }
  return null
}

/** The people who aren't in a list of others. */
const notAmong = (userIds: readonly string[], others: readonly string[]): string[] =>
  userIds.filter((userId) => !others.includes(userId))

/** The place that someone has in an event already, or was invited to. */
type PlaceOf = (userId: string) => Placed | undefined

/**
 * Gives the people who come along a booking and a place of their own. Whoever was invited to the event before gets
 * their place on that booking. Everyone's time is held.
 */
function placeOthers(
  draft: Draft,
  booked: BookedEvent,
  people: readonly string[],
  { known, placeOf }: { known: Directory; placeOf: PlaceOf }
): BookedEvent[] {
  const { event } = booked
  return people.map((userId) => {
    const before = placeOf(userId)
    if (before) {
      const invited = as(booked, before)
      sayYes(draft, invited)
      return invited
    }
    const booking = addBooking(draft, { ...toBooker(known, userId), isInvited: true })
    logEvent(draft, event, "invited", { bookingId: booking.id })
    return addPlace(draft, booked, booking, { status: "confirmed", takesNumber: true })
  })
}

async function readThere(
  engine: Engine,
  { event }: LoadedEvent,
  userIds: readonly string[],
  readPlaces: ReturnType<typeof placesOf>
): Promise<PlaceOf> {
  const rowsOf = await readPlaces([event.id])
  const places = new Map(userIds.map((userId) => [userId, rowsOf(userId)[0]]))
  const placed = await withBookings(engine, [...places.values()].filter(isPresent))
  return (userId) => placed.find(({ place }) => place.id === places.get(userId)?.id)
}

async function bookSlot(
  engine: Engine,
  asked: BookInput & { eventTypeId: string; startTime: Date },
  { readFirst, request }: { readFirst: () => Promise<LoadedBooking | null>; request: string | null }
): Promise<{ loaded: LoadedBooking; overlaps: Overlap[] }> {
  const { config } = engine
  const isForPerson = asked.person !== undefined
  const opened = await openEventType(engine, asked.eventTypeId)
  const { row } = opened
  const isByStaff = isStaffOf(opened)
  requireBooking(engine, opened)
  requireStaff(isByStaff || !isForPerson, "Only a host or manager can book for someone else.")
  requireStaff(isByStaff || !asked.allowConflicts, "Only a host or manager can book over something else.")
  requireStaff(isByStaff || asked.hostId === undefined, "Only a host or manager can pick a host.")
  // Over a conflict, it's the caller's own calendar unless they say whose.
  const ownId = opened.isHost && asked.allowConflicts ? engine.actor?.userId : undefined
  requireStaff(
    opened.isManager || !asked.allowConflicts || (asked.hostId ?? ownId) === ownId,
    "Only a manager can book over something in someone else's calendar."
  )
  const checked = await checkAdditionalFields(config, asked)
  const input = await runHook<BookInput>(engine, "book", checked, config.inputs.book, { eventType: opened.record })
  const { hostId = ownId, startTime = asked.startTime, allowConflicts = false, attendeeIds = [] } = input
  const additionalFields = keptAdditionalFields(config, input.additionalFields)
  const booker = await readBooker(engine, input, row.orgId)
  if (hostId !== undefined && !opened.hosts.some(({ userId }) => userId === hostId)) {
    refuseInput("They don't host this.", ["hostId"])
  }
  if (attendeeIds.length > 0) {
    await requireAttendees(engine, attendeeIds, row.orgId)
  }
  const start = startTime.getTime()
  const time = { start, end: start + row.settings.durationMinutes * minute }
  const isOver = whoseConflicts(engine, opened, input)
  const others = attendeeIds.filter((userId) => userId !== booker.userId)
  const known = await readDirectory(engine, others)
  const readPlaces = placesOf(engine, others)
  const { capacity } = row.settings
  const wanted: NewBooking = {
    booker,
    additionalFields,
    idempotencyKey: input.idempotencyKey ?? null,
    request
  }
  const readOwn = readOwnOf(engine, input, { userId: booker.userId, orgId: row.orgId })
  const team = teamOf(row.settings.availabilityMethod, opened.hosts)
  const always = alwaysIn(hostId === undefined ? team : withHost(team, hostId)).map(({ userId }) => userId)
  const seating: Seating = { startTime, isByStaff, hostId, others, readOwn }
  const picking: Picking = { startTime, isByStaff, hostId, isOver, looks: 0 }

  /** Finds an event to join, or picks hosts for a new one. */
  const findPlace = async (draft: Draft): Promise<{ joined: LoadedEvent } | { hosts: PickedHost[] }> => {
    const found = await findAt(engine, opened, seating)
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
      if (!allowConflicts || config.limits.peoplePerEvent <= along) {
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
      if (!isOpenNow(opened, engine.now) || start <= engine.now.getTime()) {
        refuse({ code: "CLOSED", message: "That time can't be booked now." })
      }
      await readNumbers(draft, [booker.userId, ...others].filter(isPresent))
      const place = await findPlace(draft)
      const joined = "joined" in place ? place.joined : null
      // Read after the event's own number, so nobody can be invited in between.
      // A host can have made the event longer than its event type says.
      const taken = joined ? { start: joined.event.startTime.getTime(), end: joined.event.endTime.getTime() } : time
      const requireFree = async (userIds: readonly string[]) => {
        if (userIds.length > 0 && !isWithin(await freeRanges(engine, userIds, taken), taken)) {
          refuse({ code: "TAKEN", message: "Someone who comes along isn't free then. Pick another time." })
        }
      }
      const placeOf: PlaceOf = joined ? await readThere(engine, joined, others, readPlaces) : () => undefined
      if (joined?.place) {
        const along = notAmong(others, hostIds(joined))
        if (!along.every((userId) => placeOf(userId) !== undefined)) {
          const message = "Whoever this is for has a place then already. Invite the others to that event instead."
          refuse({ code: "CONFLICT", message })
        }
        const invited = along.filter((userId) => placeOf(userId)?.place.status === "invited")
        await requireFree(invited)
        const loaded = await joinPlace(draft, joined, wanted, { isByStaff, allowConflicts })
        for (const placed of invited.map(placeOf).filter(isPresent)) {
          await joinPlace(draft, as(joined, placed), { additionalFields: null }, { isByStaff, allowConflicts })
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
          hosts.map(({ userId }) => userId)
        )
      // The ones who attend every time had a turn too, for when that changes.
      giveTurns(draft, hosts)
      const booked = placeBooker(draft, event, wanted, {
        isNew: hosts.length > 0,
        // A host who books for someone else has agreed by doing that.
        isRequest: event.event.settings.requiresConfirmation && !isForPerson
      })
      const attending = hostIds(booked)
      const directory = await readDirectory(engine, attending)
      const along = placeOthers(draft, booked, notAmong(others, attending), { known, placeOf })
      setTimer(draft, booked.event)
      const { loaded, type, data } = aboutNew(engine, booked, directory, along)
      send(draft, type, data)
      const isOverSomething = allowConflicts && hosts.length > 0
      return { loaded, overlaps: isOverSomething ? await readOverlaps(engine, booked.event, time, hosts) : [] }
    },
    whoBooks(engine, isForPerson)
  )
}

export async function book(config: Config, context: Context, asked: BookInput): Promise<Booked> {
  const engine = engineOf(config, context)
  const { eventId, eventTypeId, startTime, person, idempotencyKey } = asked
  const isForPerson = person !== undefined
  const request = idempotencyKey === undefined ? null : await fingerprint(engine, asked)
  const readFirst = async () => (request && idempotencyKey ? findFirst(engine, idempotencyKey, request) : null)
  const first = await readFirst()
  if (first) {
    return answerWith(engine, first, { isForPerson })
  }
  const making =
    eventTypeId !== undefined && startTime !== undefined
      ? bookSlot(engine, { ...asked, eventTypeId, startTime }, { readFirst, request })
      : joinEvent(engine, { ...asked, eventId: eventId ?? "" }, { readFirst, request })
  const made = await making.catch(async (error: unknown) => {
    // The other one can also have the time already.
    const again = await readFirst()
    if (!again) {
      throw error
    }
    return { loaded: again, overlaps: [] }
  })
  return answerWith(engine, made.loaded, { isForPerson, overlaps: made.overlaps })
}
