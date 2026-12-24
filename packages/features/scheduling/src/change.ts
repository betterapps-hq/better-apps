import type { Where, WriteOperation } from "better-apps"
import { toJson } from "./config.js"
import type { Engine } from "./engine.js"
import { isPresent, pagesOf, unique } from "./engine.js"
import { SchedulingError } from "./errors.js"
import {
  attendeeModel,
  bookingModel,
  eventModel,
  eventTypeModel,
  logModel,
  type AttendeeRow,
  type BookingRow,
  type ChangedBy,
  type EventRow,
  type EventTypeRow,
  type LogRow
} from "./schema.js"

type AnyRow = { id: string }
type NewMessage = { type: string; data: unknown; availableAt?: Date | undefined; isInternal: boolean }

/** Something nobody else may have, such as a number. When someone took it first, a change is worked out again. */
type Claim = { model: string; where: Where[] }

/**
 * A change, put together in memory and saved in one batch: its rows, its log and its messages. It changes the rows it's
 * given, so what's read from them afterwards is what will be saved.
 */
export type Draft = {
  engine: Engine
  by: { changedBy: ChangedBy; userId: string | null }
  created: Map<string, AnyRow[]>
  updated: Map<AnyRow, { model: string; update: Record<string, unknown> }>
  /** Writes that aren't about one row, and come before the others. */
  first: WriteOperation[]
  messages: NewMessage[]
  claims: Claim[]
  /** The last number each person has, counting the ones this change takes. */
  numbers: Map<string, number>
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
    messages: [],
    claims: [],
    numbers: new Map()
  }
}

export function create<Row extends AnyRow>(draft: Draft, model: string, row: Row): Row {
  draft.created.set(model, [...(draft.created.get(model) ?? []), row])
  return row
}

/** Changes a row that was read, or one this change makes. */
export function change<Row extends AnyRow>(draft: Draft, model: string, row: Row, update: Partial<Row>): void {
  Object.assign(row, update)
  if (!draft.created.get(model)?.includes(row)) {
    const known = draft.updated.get(row)
    draft.updated.set(row, { model, update: { ...known?.update, ...update } })
  }
}

export function changeEvent(draft: Draft, event: EventRow, update: Partial<EventRow>): void {
  change(draft, eventModel, event, { ...update, updatedAt: draft.engine.now })
}

export function changePlace(draft: Draft, row: AttendeeRow, update: Partial<AttendeeRow>): void {
  change(draft, attendeeModel, row, { ...update, updatedAt: draft.engine.now })
}

export function changeBooking(draft: Draft, booking: BookingRow, update: Partial<BookingRow>): void {
  change(draft, bookingModel, booking, { ...update, updatedAt: draft.engine.now })
}

/** Says that a value is this change's alone, such as an idempotency key. */
export function claim(draft: Draft, model: string, where: Where[]): void {
  draft.claims.push({ model, where })
}

/** Adds an entry to the log under a key that only one change can have. */
export function log(
  draft: Draft,
  logKey: string,
  entry: Pick<LogRow, "type"> & Partial<Pick<LogRow, "eventTypeId" | "eventId" | "bookingId" | "details">>
): void {
  claim(draft, logModel, [{ field: "logKey", value: logKey }])
  create<LogRow>(draft, logModel, {
    id: crypto.randomUUID(),
    eventTypeId: null,
    eventId: null,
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

/** Takes an event's next number, so a change that was worked out from an older one is refused. */
export function logEvent(
  draft: Draft,
  event: EventRow,
  type: string,
  { bookingId = null, details = null }: { bookingId?: string | null; details?: LogRow["details"] } = {}
): void {
  const lastNumber = event.lastNumber + 1
  change(draft, eventModel, event, { lastNumber })
  log(draft, `event:${event.id}:${lastNumber}`, { type, eventId: event.id, bookingId, details })
}

/** Reads the last number of everyone whose time a change sets. It has to come before what the change is decided by. */
export async function readNumbers(draft: Draft, userIds: readonly string[]): Promise<void> {
  const { db } = draft.engine
  await Promise.all(
    unique(userIds).map(async (userId) => {
      const [last] = await db.findMany<Pick<AttendeeRow, "busyNumber">>({
        model: attendeeModel,
        where: [
          { field: "userId", value: userId },
          { field: "busyNumber", operator: "ne", value: null }
        ],
        sortBy: { field: "busyNumber", direction: "desc" },
        limit: 1,
        select: ["busyNumber"]
      })
      draft.numbers.set(userId, last?.busyNumber ?? 0)
    })
  )
}

/** Someone's next number, for the row that says when they're busy. */
export function takeNumber(draft: Draft, userId: string): number {
  const last = draft.numbers.get(userId)
  if (last === undefined) {
    throw new Error("A number was taken before it was read.")
  }
  const busyNumber = last + 1
  draft.numbers.set(userId, busyNumber)
  claim(draft, attendeeModel, [
    { field: "userId", value: userId },
    { field: "busyNumber", value: busyNumber }
  ])
  return busyNumber
}

/** Adds a message for the app, or an internal one for scheduling itself. */
export function send(
  draft: Draft,
  type: string,
  data: unknown,
  { availableAt, isInternal = false }: { availableAt?: Date | undefined; isInternal?: boolean } = {}
): void {
  // As every subscriber gets it, whether it's delivered now or read back later.
  draft.messages.push({ type, data: toJson(data), availableAt, isInternal })
}

function emitAll({ engine }: Draft, messages: readonly NewMessage[]): void {
  for (const { type, data, availableAt, isInternal } of messages) {
    // A timer is nobody's, or core would credit what it does to whoever set it.
    engine.emit(type, data, { availableAt, ...(isInternal ? { author: null } : {}) })
  }
}

// Rows come after the ones they point to.
const order = [bookingModel, eventModel]

/** The rows in one statement. D1 takes 100 values in it, and what they change to takes some too. */
const updatedAtOnce = 50

/** One statement for all the rows of a table that change to the same. */
function toUpdates(updated: Draft["updated"]): WriteOperation[] {
  const groups = new Map<string, { ids: string[]; model: string; update: Record<string, unknown> }>()
  for (const [{ id }, { model, update }] of updated) {
    const key = `${model} ${JSON.stringify(update)}`
    const group = groups.get(key) ?? { ids: [], model, update }
    group.ids.push(id)
    groups.set(key, group)
  }
  return [...groups.values()].flatMap(({ ids, model, update }) =>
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
    ...models.flatMap((model): WriteOperation[] => {
      const data = created.get(model)
      return data ? [{ type: "createMany", model, data }] : []
    }),
    ...toUpdates(updated)
  ])
  // Core holds a subscriber's later messages until its own is removed, so one from a batch that failed would stay.
  if (engine.isDelivery) {
    emitAll(draft, messages.filter(isLater))
  }
}

const isEmpty = ({ created, updated, first, messages }: Draft) =>
  created.size + updated.size + first.length + messages.length === 0

/** Whether another change took something this one wanted. */
async function wasBeaten({ engine, claims }: Draft): Promise<boolean> {
  const found = await Promise.all(
    claims.map(async ({ model, where }) => engine.db.findOne({ model, where, select: ["id"] }))
  )
  return found.some(isPresent)
}

/** How long a change keeps trying when others get there first, in milliseconds. */
const patience = 10_000
const longestWait = 400

/**
 * Works a change out and saves it. When another one got there first, it's worked out again from what's there now, after
 * a short random wait, so many people who want the same thing don't all try again at once.
 */
export async function makeChange<Result>(
  engine: Engine,
  work: (draft: Draft) => Promise<Result>,
  by?: Draft["by"]
): Promise<Result> {
  const started = performance.now()
  for (let attempt = 1; ; attempt += 1) {
    const draft = newDraft(engine, by)
    const result = await work(draft)
    if (isEmpty(draft)) {
      return result
    }
    try {
      await save(draft)
      return result
    } catch (error) {
      if (!(await wasBeaten(draft))) {
        throw error
      }
      if (performance.now() - started > patience) {
        throw new SchedulingError("CONFLICT", "Too many people are changing this at once. Try again.", { cause: error })
      }
      await new Promise((resolve) => setTimeout(resolve, Math.random() * Math.min(longestWait, 20 * 2 ** attempt)))
    }
  }
}
