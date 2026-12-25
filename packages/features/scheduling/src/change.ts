import type { Where, WriteOperation } from "better-apps"
import { toJson } from "./config.js"
import type { Engine } from "./engine.js"
import { findIn, isPresent, unique } from "./engine.js"
import { SchedulingError } from "./errors.js"
import { pagesOf } from "./pagesOf.js"
import {
  attendeeModel,
  bookingModel,
  eventModel,
  eventTypeModel,
  logModel,
  seriesModel,
  type AttendeeRow,
  type BookingRow,
  type ChangedBy,
  type EventRow,
  type EventTypeRow,
  type LogRow,
  type SeriesRow
} from "./schema.js"

type AnyRow = { id: string }
type NewMessage = {
  type: string
  data: unknown
  availableAt?: Date | undefined
  /** Whether nobody did it, or core would credit it to whoever makes the change. */
  isNobodys: boolean
}

/** The same change to the rows of everyone in some events who has one of some statuses, besides a few. */
type ForEveryone = {
  eventIds: Set<string>
  except: Set<string>
  where: readonly Where[]
  update: Partial<AttendeeRow>
}

/** Something nobody else may have, such as a number. When someone took it first, a change is worked out again. */
type Claim = { model: string; where: Where[] }

/**
 * A change, put together in memory and saved in one batch: its rows, its log and its messages. It changes the rows it's
 * given, so what's read from them afterwards is what will be saved.
 */
export type Draft = {
  engine: Engine
  by: { changedBy: ChangedBy; userId: string | null }
  created: Map<string, Set<AnyRow>>
  updated: Map<AnyRow, { model: string; update: Record<string, unknown> }>
  /** Writes that aren't about one row, and come before the others. */
  first: WriteOperation[]
  /** What changes for everyone in some events, however many they are. These come right after the first ones. */
  forEveryone: ForEveryone[]
  /** What needs to see what others saved at the same moment too, so it runs once this is saved. */
  after: (() => Promise<void>)[]
  messages: NewMessage[]
  claims: Claim[]
  /** The last number each person has, counting the ones this change takes. */
  numbers: Map<string, number>
  /** The people whose number this change took. */
  numbered: Set<string>
  /** The events and series that this change took a number of. */
  counted: Set<string>
  /** The dates of a series that move, end or come back. */
  redated: Set<EventRow>
}

/** Who does something as a host or manager: the app's own server code, or whoever is signed in. */
export function byStaff({ trusted, actor }: Engine): Draft["by"] {
  return trusted ? { changedBy: "app", userId: null } : { changedBy: "user", userId: actor?.userId ?? null }
}

export function newDraft(engine: Engine, by: Draft["by"] = { changedBy: "app", userId: null }): Draft {
  return {
    engine,
    by,
    created: new Map(),
    updated: new Map(),
    first: [],
    forEveryone: [],
    after: [],
    messages: [],
    claims: [],
    numbers: new Map(),
    numbered: new Set(),
    counted: new Set(),
    redated: new Set()
  }
}

export function create<Row extends AnyRow>(draft: Draft, model: string, row: Row): Row {
  const rows = draft.created.get(model) ?? new Set()
  draft.created.set(model, rows.add(row))
  return row
}

/** Changes a row that was read, or one this change makes. */
export function change<Row extends AnyRow>(draft: Draft, model: string, row: Row, update: Partial<Row>): void {
  Object.assign(row, update)
  if (!draft.created.get(model)?.has(row)) {
    const known = draft.updated.get(row)
    draft.updated.set(row, { model, update: { ...known?.update, ...update } })
  }
}

export function changeEvent(draft: Draft, event: EventRow, update: Partial<EventRow>): void {
  const { status, startTime = event.startTime } = update
  if (event.seriesId !== null && (status !== undefined || startTime.getTime() !== event.startTime.getTime())) {
    draft.redated.add(event)
  }
  change(draft, eventModel, event, { ...update, updatedAt: draft.engine.now })
}

export function changeSeries(draft: Draft, series: SeriesRow, update: Partial<SeriesRow>): void {
  change(draft, seriesModel, series, { ...update, updatedAt: draft.engine.now })
}

export function changePlace(draft: Draft, row: AttendeeRow, update: Partial<AttendeeRow>): void {
  change(draft, attendeeModel, row, { ...update, updatedAt: draft.engine.now })
}

export function changeBooking(draft: Draft, booking: BookingRow, update: Partial<BookingRow>): void {
  change(draft, bookingModel, booking, { ...update, updatedAt: draft.engine.now })
}

/**
 * Changes the rows of everyone in an event that some conditions find. Events that change in the same way share a
 * statement, so a class with a date each week is cancelled in as many as a call.
 */
export function changeForEveryone(
  draft: Draft,
  eventId: string,
  { where, except, update }: { where: readonly Where[]; except: readonly string[]; update: Partial<AttendeeRow> }
): void {
  const { forEveryone } = draft
  const keyOf = (one: Pick<ForEveryone, "where" | "update">) => JSON.stringify([one.where, one.update])
  const key = keyOf({ where, update })
  // What's done to one event stays in its order.
  const from = Math.max(-1, ...forEveryone.map((one, index) => (one.eventIds.has(eventId) ? index : -1)))
  const same = forEveryone.find((one, index) => index >= from && keyOf(one) === key)
  if (same) {
    same.eventIds.add(eventId)
    except.forEach((id) => same.except.add(id))
  } else {
    forEveryone.push({ eventIds: new Set([eventId]), except: new Set(except), where, update })
  }
}

const toStatement = ({ eventIds, except, where, update }: ForEveryone): WriteOperation => ({
  type: "updateMany",
  model: attendeeModel,
  where: [
    { field: "eventId", operator: "in", value: [...eventIds] },
    { field: "role", value: "attendee" },
    ...(except.size === 0 ? [] : [{ field: "id", operator: "not_in" as const, value: [...except] }]),
    ...where
  ],
  update
})

/** Says that a value is this change's alone, such as an idempotency key. */
export function claim(draft: Draft, model: string, where: Where[]): void {
  draft.claims.push({ model, where })
}

/** Adds an entry to the log under a key that only one change can have. */
export function log(
  draft: Draft,
  logKey: string,
  entry: Pick<LogRow, "type"> & Partial<Pick<LogRow, "eventTypeId" | "eventId" | "seriesId" | "bookingId" | "details">>,
  { isClaimed = true }: { isClaimed?: boolean } = {}
): void {
  if (isClaimed) {
    claim(draft, logModel, [{ field: "logKey", value: logKey }])
  }
  create<LogRow>(draft, logModel, {
    id: crypto.randomUUID(),
    eventTypeId: null,
    eventId: null,
    seriesId: null,
    bookingId: null,
    details: null,
    ...entry,
    logKey,
    ...draft.by,
    createdAt: draft.engine.now
  })
}

/** Takes an event type's next number, so two people who change it at once can't mix up what each of them wanted. */
export function logEventType(draft: Draft, row: EventTypeRow, type: string): void {
  const lastNumber = row.lastNumber + 1
  change(draft, eventTypeModel, row, { lastNumber })
  log(draft, `eventType:${row.id}:${lastNumber}`, { type, eventTypeId: row.id })
}

/** Whose booking an entry is about, and what else is kept of it. */
type About = { bookingId?: string | null; details?: LogRow["details"] }

/** Takes an event's next number, so a change that was worked out from an older one is refused. */
export function logEvent(
  draft: Draft,
  event: EventRow,
  type: string,
  { bookingId = null, details = null }: About = {}
): void {
  const lastNumber = event.lastNumber + 1
  change(draft, eventModel, event, { lastNumber })
  // The numbers of one change follow each other, so whoever took the first one has them all.
  const isClaimed = !draft.counted.has(event.id)
  draft.counted.add(event.id)
  log(draft, `event:${event.id}:${lastNumber}`, { type, eventId: event.id, bookingId, details }, { isClaimed })
}

/** Takes a booking's next number, so two changes that are about several of its dates follow each other. */
export function logBooking(draft: Draft, booking: BookingRow, type: string): void {
  const lastNumber = booking.lastNumber + 1
  change(draft, bookingModel, booking, { lastNumber })
  log(draft, `booking:${booking.id}:${lastNumber}`, { type, bookingId: booking.id })
}

/** Takes a series' next number, so two changes to its dates or its rule follow each other. */
export function logSeries(
  draft: Draft,
  series: SeriesRow,
  type: string,
  { bookingId = null, details = null }: About = {}
): void {
  const lastNumber = series.lastNumber + 1
  change(draft, seriesModel, series, { lastNumber })
  const isClaimed = !draft.counted.has(series.id)
  draft.counted.add(series.id)
  log(draft, `series:${series.id}:${lastNumber}`, { type, seriesId: series.id, bookingId, details }, { isClaimed })
}

/**
 * Brings a series up to date with those of its dates that move, end or come back. It takes the series' number before it
 * reads the others, so two dates that end at once can't each find the other one still on. A change that tells about the
 * series does this before it does.
 */
export async function settleSeries(draft: Draft): Promise<void> {
  const { db } = draft.engine
  const ids = unique([...draft.redated].map(({ seriesId }) => seriesId).filter(isPresent))
  const known = [...(draft.created.get(seriesModel) ?? []), ...draft.updated.keys()]
  const read = await findIn<SeriesRow>(db, seriesModel, "id", ids)
  await Promise.all(
    read.map(async (row) => {
      const series = (known.find(({ id }) => id === row.id) as SeriesRow | undefined) ?? row
      const dates = [...draft.redated].filter(({ seriesId }) => seriesId === series.id)
      const others = async (direction: "asc" | "desc") =>
        db.findMany<Pick<EventRow, "startTime">>({
          model: eventModel,
          where: [
            { field: "seriesId", value: series.id },
            { field: "status", value: "scheduled" },
            { field: "id", operator: "not_in", value: dates.map(({ id }) => id) }
          ],
          sortBy: { field: "startTime", direction },
          limit: 1,
          select: ["startTime"]
        })
      const ends = await Promise.all([others("asc"), others("desc")])
      const starts = [...ends.flat(), ...dates.filter(({ status }) => status === "scheduled")].map(({ startTime }) =>
        startTime.getTime()
      )
      changeSeries(
        draft,
        series,
        starts.length === 0
          ? { status: "cancelled" }
          : {
              status: "scheduled",
              firstStartTime: new Date(Math.min(...starts)),
              lastStartTime: new Date(Math.max(...starts))
            }
      )
      if (!draft.counted.has(series.id)) {
        logSeries(draft, series, "dates")
      }
    })
  )
  draft.redated.clear()
}

/** The most bytes in one message. Queues and webhooks often stop at a megabyte. */
const largestMessage = 900_000

const sizeOf = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length

/** A message with very many people or events, in parts that aren't too large. Each is about the same thing. */
function inParts(data: unknown): unknown[] {
  if (sizeOf(data) <= largestMessage) {
    return [data]
  }
  const lists = Object.entries(data as object).filter(([, list]) => Array.isArray(list) && list.length > 1)
  const [longest] = lists
    .map(([name, list]) => ({ name, list: list as unknown[], size: sizeOf(list) }))
    .sort((a, b) => b.size - a.size)
  if (!longest) {
    return [data]
  }
  const { name, list } = longest
  const room = largestMessage - sizeOf({ ...(data as object), [name]: [] })
  const parts: unknown[][] = []
  let left = 0
  for (const one of list) {
    const size = sizeOf(one) + 1
    if (parts.length === 0 || size > left) {
      parts.push([])
      left = room
    }
    parts.at(-1)?.push(one)
    left -= size
  }
  return parts.map((part) => ({ ...(data as object), [name]: part }))
}

/** Adds a message for the app, or an internal one for scheduling itself. */
export function send(
  draft: Draft,
  type: string,
  data: unknown,
  { availableAt, isInternal = false }: { availableAt?: Date | undefined; isInternal?: boolean } = {}
): void {
  const isNobodys = isInternal || draft.by.changedBy === "noAnswer"
  // As every subscriber gets it, whether it's delivered now or read back later.
  for (const part of inParts(toJson(data))) {
    draft.messages.push({ type, data: part, availableAt, isNobodys })
  }
}

function emitAll({ engine }: Draft, messages: readonly NewMessage[]): void {
  for (const { type, data, availableAt, isNobodys } of messages) {
    engine.emit(type, data, { availableAt, ...(isNobodys ? { author: null } : {}) })
  }
}

// Rows come after the ones they point to.
const order = [seriesModel, bookingModel, eventModel]

/** The rows in one statement, which has their ids as one value. */
const updatedAtOnce = 1000

/** One statement for all the rows of a table that change to the same. */
function toUpdates(updated: Draft["updated"]): WriteOperation[] {
  const groups = new Map<string, { ids: string[]; model: string; update: Record<string, unknown> }>()
  for (const [{ id }, { model, update }] of updated) {
    const key = `${model} ${JSON.stringify(update)}`
    const group = groups.get(key) ?? { ids: [], model, update }
    group.ids.push(id)
    groups.set(key, group)
  }
  // The database can make updates of the same fields that follow each other in one statement.
  const fieldsOf = ({ model, update }: { model: string; update: Record<string, unknown> }) =>
    `${model} ${Object.keys(update).join()}`
  const inOrder = [...groups.values()].sort((a, b) => (fieldsOf(a) < fieldsOf(b) ? -1 : 1))
  return inOrder.flatMap(({ ids, model, update }) =>
    pagesOf(ids, updatedAtOnce).map((value): WriteOperation => ({
      type: "updateMany",
      model,
      where: [{ field: "id", operator: "in", value }],
      update
    }))
  )
}

export async function save(draft: Draft): Promise<void> {
  const { engine, created, updated, messages } = draft
  const isLater = ({ availableAt }: NewMessage) => availableAt !== undefined
  emitAll(
    draft,
    messages.filter((message) => !engine.isDelivery || !isLater(message))
  )
  const models = [...order, ...[...created.keys()].filter((model) => !order.includes(model))]
  await engine.db.batch([
    ...draft.first,
    ...draft.forEveryone.map(toStatement),
    ...models.flatMap((model): WriteOperation[] => {
      const rows = created.get(model)
      return rows ? [{ type: "createMany", model, data: [...rows] }] : []
    }),
    ...toUpdates(updated)
  ])
  // Core holds a subscriber's later messages until its own is removed, so one from a batch that failed would stay.
  if (engine.isDelivery) {
    emitAll(draft, messages.filter(isLater))
  }
}

async function finish({ engine, after }: Draft): Promise<void> {
  try {
    await Promise.all(after.map(async (run) => run()))
  } catch (error) {
    engine.reportError(error)
  }
}

const isEmpty = ({ created, updated, first, forEveryone, messages }: Draft) =>
  created.size + updated.size + first.length + forEveryone.length + messages.length === 0

/** Whether another change took something this one wanted. A change to many events claims a number of each. */
async function wasBeaten({ engine: { db }, claims }: Draft): Promise<boolean> {
  const logKeys = claims.flatMap(({ model, where: [key] }) =>
    model === logModel && key && "value" in key && typeof key.value === "string" ? [key.value] : []
  )
  const others = claims.filter(({ model }) => model !== logModel)
  const [taken, found] = await Promise.all([
    findIn<LogRow>(db, logModel, "logKey", logKeys, [], ["id"]),
    Promise.all(others.map(async ({ model, where }) => db.findOne({ model, where, select: ["id"] })))
  ])
  return taken.length > 0 || found.some(isPresent)
}

/** How long a change keeps trying when others get there first, in milliseconds. */
const patience = 10_000
const longestWait = 1000

/**
 * Works a change out and saves it. When another one got there first, it's worked out again from what's there now, after
 * a random wait, so many people who want the same thing don't all try again at once. It's as long as a few tries take,
 * which is longer when there are more of them, or when the database is slow.
 */
export async function makeChange<Result>(
  engine: Engine,
  work: (draft: Draft) => Promise<Result>,
  by?: Draft["by"]
): Promise<Result> {
  const started = performance.now()
  for (;;) {
    const began = performance.now()
    const draft = newDraft(engine, by)
    const result = await work(draft)
    await settleSeries(draft)
    if (isEmpty(draft)) {
      return result
    }
    try {
      await save(draft)
    } catch (error) {
      if (!(await wasBeaten(draft))) {
        throw error
      }
      if (performance.now() - started > patience) {
        throw new SchedulingError("CONFLICT", "Too many people are changing this at once. Try again.", { cause: error })
      }
      await new Promise((resolve) =>
        setTimeout(resolve, Math.random() * Math.min(longestWait, (performance.now() - began) * 10))
      )
      continue
    }
    await finish(draft)
    return result
  }
}
