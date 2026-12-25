import type { IdentityUser } from "better-apps"
import { showBooking, standingsIn, type OpenBooking } from "./access.js"
import { readOverlaps, teamAt, withBreaks, type Host } from "./availability.js"
import { byStaff, claim, create, logEvent, makeChange, send, type Draft } from "./change.js"
import { toText } from "./changesIn.js"
import { checkData, keptData, type Config } from "./config.js"
import { engineOf, membersAmong, type Context, type Engine } from "./engine.js"
import { forbid, refuseInput, SchedulingError } from "./errors.js"
import { isOpenNow, isStaffOf, openEventType, readHosts, type OpenEventType } from "./eventTypes.js"
import { bookableAs, readHostDays, requireBooking } from "./getAvailability.js"
import { sizeOf, teamOf, withHost } from "./hosting.js"
import { randomKey } from "./ids.js"
import type { Parsed } from "./inputs.js"
import { hostsIn, loadBooking, readDirectory, type BookedEvent, type LoadedBooking } from "./load.js"
import { minute } from "./localTime.js"
import { aboutBooking } from "./messages.js"
import { refuse } from "./notice.js"
import { readNumbers, takeNumber } from "./numbers.js"
import { addHost, giveTurns, newRow } from "./places.js"
import type { Booking, BookingEvent, Overlap } from "./records.js"
import { askHost, endInTheWay } from "./requests.js"
import { requireStaff, runHook } from "./rules.js"
import {
  attendeeModel,
  bookingModel,
  eventModel,
  logModel,
  type BookingRow,
  type EventRow,
  type EventSettings,
  type EventTypeHostRow,
  type EventTypeSettings,
  type LogRow
} from "./schema.js"
import { setTimer } from "./timers.js"

export type Booked = {
  booking: Booking
  events: BookingEvent[]
  /** Opens the booking without an account. `null` when a host or manager booked for someone else. */
  key: string | null
  /** What a host or manager booked over. */
  overlaps: Overlap[]
}

type BookInput = Parsed<"book">

/** What an app's form asked, before the app's hook gets it. */
export async function checkAdditionalFields<Input extends { additionalFields?: unknown }>(
  { options }: Config,
  input: Input
): Promise<Input> {
  const fields = await checkData(options.additionalFields, input.additionalFields, "additionalFields")
  return { ...input, additionalFields: fields ?? undefined }
}

/** The same as it's saved, after the hook. */
export function keptAdditionalFields(config: Config, value: unknown): Record<string, unknown> | null {
  const fields = keptData(config.options.additionalFields, value, "additionalFields")
  const most = config.limits.additionalFieldsSize
  if (fields && new TextEncoder().encode(JSON.stringify(fields)).length > most) {
    refuseInput(`The \`additionalFields\` can be ${most} bytes at most.`, ["additionalFields"])
  }
  return fields
}

/** Whoever a booking is for. */
type Booker = Pick<BookingRow, "userId" | "name" | "email" | "timeZone">

const emailOf = (user: IdentityUser | undefined) => user?.email?.toLowerCase() ?? null

/** Who it's for: the person a host names, whoever is signed in, or a visitor who types who they are. */
async function readBooker(engine: Engine, input: BookInput, orgId: string): Promise<Booker> {
  const { person, name, email, timeZone } = input
  const { actor, trusted } = engine
  if (person && (name !== undefined || email !== undefined)) {
    refuseInput("Put the name and address of who it's for in `person`.", ["person"])
  }
  if (person && "name" in person) {
    return { userId: null, name: person.name, email: person.email ?? null, timeZone: timeZone ?? null }
  }
  if (person && orgId === "" && !trusted) {
    forbid("Without an organization, only the app's server can book for someone's account. Use their name instead.")
  }
  if (person && !(await membersAmong(engine, [person.userId], orgId)).has(person.userId)) {
    refuseInput("They have to be a member of the organization. Use their name instead.", ["person", "userId"])
  }
  const userId = person?.userId ?? actor?.userId ?? null
  const isKnown = userId !== null && (person !== undefined || !actor?.anonymous)
  const directory = isKnown ? await readDirectory(engine, [userId]) : null
  if (!isKnown && (name === undefined || email === undefined)) {
    refuseInput("Without an account, a booking needs a name and an email address.", [
      name === undefined ? "name" : "email"
    ])
  }
  const user = userId === null ? undefined : directory?.users.get(userId)
  return {
    userId,
    name: name ?? user?.name ?? null,
    email: email ?? emailOf(user),
    timeZone: timeZone ?? (userId === null ? undefined : directory?.schedules.get(userId)?.timeZone) ?? null
  }
}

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

/** What was asked for, as a fingerprint, so a key sent again is known without keeping who it was for. */
async function fingerprint(engine: Engine, input: BookInput): Promise<string> {
  const { idempotencyKey: _, ...request } = input
  const text = toText({ ...request, userId: engine.actor?.userId ?? null })
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")
}

/** The booking that was already made with an idempotency key, when it's for the same thing. */
async function findFirst(engine: Engine, idempotencyKey: string, request: string): Promise<LoadedBooking | null> {
  const { db } = engine
  const booking = await db.findOne<BookingRow>({
    model: bookingModel,
    where: [{ field: "idempotencyKey", value: idempotencyKey }]
  })
  if (!booking) {
    return null
  }
  const [entry, loaded] = await Promise.all([
    db.findOne<LogRow>({
      model: logModel,
      where: [
        { field: "bookingId", value: booking.id },
        { field: "type", value: "booked" }
      ]
    }),
    loadBooking(engine, booking.id)
  ])
  if (entry?.details?.["request"] !== request || !loaded) {
    throw new SchedulingError("CONFLICT", "This idempotency key belongs to another booking.")
  }
  return loaded
}

/** What the call answers. Whoever books for someone else doesn't get the key to it. */
async function answer(
  engine: Engine,
  loaded: LoadedBooking,
  { isForPerson, overlaps = [] }: { isForPerson: boolean; overlaps?: Overlap[] }
): Promise<Booked> {
  const directory = await readDirectory(
    engine,
    loaded.events.flatMap(({ hosts }) => hosts.map(({ userId }) => userId))
  )
  const standings = await standingsIn(engine, loaded.events, directory, { hasKey: !isForPerson })
  const opened: OpenBooking = { ...loaded, directory, standings, hasKey: !isForPerson }
  const { booking, events } = showBooking(engine, opened)
  return { booking, events, key: isForPerson && !engine.trusted ? null : loaded.booking.key, overlaps }
}

type PickedHost = Host & EventTypeHostRow

type Planned = {
  opened: OpenEventType
  /** Who attends, the fixed ones first. */
  hosts: PickedHost[]
  booker: Booker
  additionalFields: Record<string, unknown> | null
  idempotencyKey: string | null
  request: string | null
  time: { start: number; end: number }
}

/** Puts together a booking, the event it makes, and who's in it. */
function compose(draft: Draft, planned: Planned): BookedEvent {
  const { opened, hosts, booker, additionalFields, idempotencyKey, request, time } = planned
  const { now } = draft.engine
  const { row } = opened
  const booking = create<BookingRow>(draft, bookingModel, {
    id: crypto.randomUUID(),
    key: randomKey(),
    idempotencyKey,
    ...booker,
    additionalFields,
    createdAt: now,
    updatedAt: now
  })
  if (idempotencyKey !== null) {
    claim(draft, bookingModel, [{ field: "idempotencyKey", value: idempotencyKey }])
  }
  const event = create<EventRow>(draft, eventModel, {
    id: crypto.randomUUID(),
    orgId: row.orgId,
    eventTypeId: row.id,
    status: "scheduled",
    title: row.title,
    description: row.settings.description,
    startTime: new Date(time.start),
    endTime: new Date(time.end),
    timeZone: hosts[0]?.schedule?.timeZone ?? booker.timeZone ?? "UTC",
    settings: settingsOf(row.settings),
    data: null,
    reason: null,
    endedBy: null,
    endedById: null,
    changedAlone: [],
    nextDueAt: null,
    lastNumber: 0,
    createdAt: now,
    updatedAt: now
  })
  const hostPlaces = hosts.map((host) => {
    return addHost(draft, event, host.userId)
  })
  // The ones who attend every time had a turn too, for when that changes.
  giveTurns(draft, hosts)
  const { userId } = booker
  const place = create(
    draft,
    attendeeModel,
    newRow(
      event,
      {
        role: "attendee",
        bookingId: booking.id,
        userId,
        email: userId === null ? booker.email : null,
        busyFrom: event.startTime,
        busyTo: event.endTime,
        busyNumber: userId === null ? null : takeNumber(draft, userId)
      },
      now
    )
  )
  logEvent(draft, event, "booked", { bookingId: booking.id, details: request === null ? null : { request } })
  setTimer(draft, event)
  return { event, hosts: hostsIn(hostPlaces), place, booking, ranOut: false }
}

/** Who books: the app, a host or manager for someone else, or whoever it's for. */
function whoBooks(engine: Engine, isForPerson: boolean): Draft["by"] {
  const by = byStaff(engine)
  return engine.trusted || isForPerson ? by : { ...by, changedBy: "attendee" }
}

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

export async function book(config: Config, context: Context, asked: BookInput): Promise<Booked> {
  const engine = engineOf(config, context)
  const isForPerson = asked.person !== undefined
  const idempotencyKey = asked.idempotencyKey ?? null
  const request = idempotencyKey === null ? null : await fingerprint(engine, asked)
  const readFirst = async () => (request && idempotencyKey ? findFirst(engine, idempotencyKey, request) : null)
  const first = await readFirst()
  if (first) {
    return answer(engine, first, { isForPerson })
  }

  const opened = await openEventType(engine, asked.eventTypeId)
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
  const input = await runHook(engine, "book", checked, config.inputs.book, { eventType: opened.record })
  const { hostId = ownId, startTime, allowConflicts = false } = input
  const additionalFields = keptAdditionalFields(config, input.additionalFields)
  const { row } = opened
  const booker = await readBooker(engine, input, row.orgId)
  if (hostId !== undefined && !opened.hosts.some(({ userId }) => userId === hostId)) {
    refuseInput("They don't host this.", ["hostId"])
  }
  const start = startTime.getTime()
  const time = { start, end: start + row.settings.durationMinutes * minute }
  const isOver = whoseConflicts(engine, opened, input)
  // A host who books for someone else has agreed by doing that.
  const isRequest = row.settings.requiresConfirmation && !isForPerson

  const picking = { startTime, isByStaff, hostId, isOver, looks: 0 }
  let isRetry = false
  const making = makeChange(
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
      await readNumbers(draft, booker.userId ? [booker.userId] : [])
      const hosts = await readPicked(draft, opened, picking)
      const booked = compose(draft, { opened, hosts, booker, additionalFields, idempotencyKey, request, time })
      if (isRequest) {
        askHost(draft, booked)
      }
      const loaded: LoadedBooking = { booking: booked.booking, events: [booked] }
      const directory = await readDirectory(
        engine,
        hosts.map(({ userId }) => userId)
      )
      if (isRequest) {
        send(draft, "booking.requested", aboutBooking(engine, loaded, directory, [{ loaded: booked, before: {} }]))
      } else {
        const events = [{ loaded: booked, before: { previousStatus: null } }]
        send(draft, "booking.confirmed", aboutBooking(engine, loaded, directory, events))
      }
      return { loaded, overlaps: allowConflicts ? await readOverlaps(engine, booked.event, time, hosts) : [] }
    },
    whoBooks(engine, isForPerson)
  )
  const made = await making.catch(async (error: unknown) => {
    // The other one can also have the time already.
    const again = await readFirst()
    if (!again) {
      throw error
    }
    return { loaded: again, overlaps: [] }
  })
  return answer(engine, made.loaded, { isForPerson, overlaps: made.overlaps })
}
