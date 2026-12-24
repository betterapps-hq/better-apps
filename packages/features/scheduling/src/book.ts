import type { IdentityUser } from "better-apps"
import { showBooking, standingsIn, type OpenBooking } from "./access.js"
import { readOverlaps, whyNotOpen, withBreaks, type Bookable, type Host } from "./availability.js"
import { byStaff, claim, create, logEvent, makeChange, send, type Draft } from "./change.js"
import { toText } from "./changesIn.js"
import { checkData, keptData, type Config } from "./config.js"
import { engineOf, membersAmong, type Context, type Engine } from "./engine.js"
import { forbid, refuseInput, SchedulingError } from "./errors.js"
import { isOpenNow, isStaffOf, openEventType, type OpenEventType } from "./eventTypes.js"
import { readFreeHosts, requireBooking } from "./getAvailability.js"
import { randomKey } from "./ids.js"
import type { Parsed } from "./inputs.js"
import { loadBooking, readDirectory, type BookedEvent, type LoadedBooking } from "./load.js"
import { minute } from "./localTime.js"
import { aboutBooking } from "./messages.js"
import { refuse } from "./notice.js"
import { readNumbers, takeNumber } from "./numbers.js"
import type { Booking, BookingEvent, Overlap } from "./records.js"
import { requireStaff, runHook } from "./rules.js"
import {
  attendeeModel,
  bookingModel,
  eventModel,
  logModel,
  type AttendeeRow,
  type BookingRow,
  type EventRow,
  type EventSettings,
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
function settingsOf({ description: _, durationMinutes: _length, isPaused: _paused, ...settings }: EventTypeSettings) {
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
async function findFirst({ db }: Engine, idempotencyKey: string, request: string): Promise<LoadedBooking | null> {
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
    loadBooking(db, booking.id)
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

type NewPlace = Pick<AttendeeRow, "role" | "userId" | "email" | "bookingId" | "busyFrom" | "busyTo" | "busyNumber">

export function newRow({ id, orgId, startTime, eventTypeId }: EventRow, place: NewPlace, now: Date): AttendeeRow {
  return {
    id: crypto.randomUUID(),
    eventId: id,
    orgId,
    startTime,
    eventTypeId,
    status: "confirmed",
    answer: null,
    comment: null,
    proposedStartTime: null,
    proposedEndTime: null,
    answeredAt: null,
    reason: null,
    endedBy: null,
    endedById: null,
    createdAt: now,
    updatedAt: now,
    ...place
  }
}

type Planned = {
  opened: OpenEventType
  host: Host
  booker: Booker
  additionalFields: Record<string, unknown> | null
  idempotencyKey: string | null
  request: string | null
  time: { start: number; end: number }
}

/** Puts together a booking, the event it makes, and who's in it. */
function compose(draft: Draft, planned: Planned): BookedEvent {
  const { opened, host, booker, additionalFields, idempotencyKey, request, time } = planned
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
    timeZone: host.schedule?.timeZone ?? booker.timeZone ?? "UTC",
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
  const busy = withBreaks(time.start, time.end, event.settings)
  const hostPlace = create(
    draft,
    attendeeModel,
    newRow(
      event,
      {
        role: "host",
        bookingId: null,
        userId: host.userId,
        email: null,
        busyFrom: new Date(busy.start),
        busyTo: new Date(busy.end),
        busyNumber: takeNumber(draft, host.userId)
      },
      now
    )
  )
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
  return { event, hosts: [hostPlace], place, booking }
}

/** Who books: the app, a host or manager for someone else, or whoever it's for. */
function whoBooks(engine: Engine, isForPerson: boolean): Draft["by"] {
  const by = byStaff(engine)
  return engine.trusted || isForPerson ? by : { ...by, changedBy: "attendee" }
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
  const checked = await checkAdditionalFields(config, asked)
  const input = await runHook(engine, "book", checked, config.inputs.book, { eventType: opened.record })
  const { hostId, allowConflicts = false } = input
  const additionalFields = keptAdditionalFields(config, input.additionalFields)
  const { row } = opened
  const booker = await readBooker(engine, input, row.orgId)
  const candidates = opened.hosts.filter(({ userId }) => hostId === undefined || userId === hostId)
  if (candidates.length === 0) {
    refuseInput("They don't host this.", ["hostId"])
  }
  const start = input.startTime.getTime()
  const bookable: Bookable = {
    eventTypeId: row.id,
    settings: row.settings,
    durationMinutes: row.settings.durationMinutes
  }
  const time = { start, end: start + bookable.durationMinutes * minute }

  const making = makeChange(
    engine,
    async (draft) => {
      await readNumbers(draft, [...candidates.map(({ userId }) => userId), ...(booker.userId ? [booker.userId] : [])])
      const [host] = await readFreeHosts(engine, { orgId: row.orgId, hosts: candidates }, time)
      if (!isOpenNow(opened, engine.now) || start <= engine.now.getTime()) {
        refuse({ code: "CLOSED", message: "That time can't be booked now." })
      }
      if (!host) {
        return refuse({ code: "TAKEN", message: "That time isn't open. Pick another one." })
      }
      const refusal = allowConflicts ? null : whyNotOpen(bookable, host, start, { now: engine.now, isStaff: isByStaff })
      if (refusal) {
        refuse(refusal)
      }
      const booked = compose(draft, { opened, host, booker, additionalFields, idempotencyKey, request, time })
      const loaded: LoadedBooking = { booking: booked.booking, events: [booked] }
      const directory = await readDirectory(engine, [host.userId])
      send(
        draft,
        "booking.confirmed",
        aboutBooking(engine, loaded, directory, [{ loaded: booked, before: { previousStatus: null } }])
      )
      return { loaded, overlaps: allowConflicts ? await readOverlaps(engine, booked.event, time, [host]) : [] }
    },
    whoBooks(engine, isForPerson)
  )
  const made = await making.catch(async (error: unknown) => {
    // Sent twice at once, the other one can be what's in the way.
    const again = await readFirst()
    if (!again) {
      throw error
    }
    return { loaded: again, overlaps: [] }
  })
  return answer(engine, made.loaded, { isForPerson, overlaps: made.overlaps })
}
