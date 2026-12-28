import type { Where, WriteOperation } from "better-apps"
import type { Engine } from "./engine.js"
import type { SentData, SentMessages } from "./events.js"
import type { LoadedEvent, LoadedSeries } from "./load.js"
import { pagesOf } from "./pagesOf.js"
import type { Range } from "./ranges.js"
import type { EndingRule } from "./records.js"
import type { KnownResources } from "./resourceDays.js"
import {
  attendeeModel,
  bookingModel,
  eventModel,
  eventTypeModel,
  logModel,
  resourceModel,
  seriesModel,
  type AttendeeRow,
  type BookingRow,
  type ChangedBy,
  type EventRow,
  type EventTypeRow,
  type LogRow,
  type ResourceRow,
  type SeriesRow
} from "./schema.js"

type AnyRow = { id: string }
type NewMessage<Type extends keyof SentData = keyof SentData> = {
  type: Type
  data: SentData[Type]
  availableAt?: Date | undefined
  isNobodys: boolean
}

/**
 * When someone's place is, and when it keeps them busy. Both are copies, so nobody has to look at the event to find
 * them. Nothing sets them by hand: `setPlace` works out when they're busy, and `changeEvent` takes the start along.
 */
type Times = "startTime" | "busyFrom" | "busyTo"
type Never<Key extends string> = { [_ in Key]?: never }

/** What a change can say of a place, apart from its status. That goes together with its times. */
export type PlaceUpdate = Partial<Omit<AttendeeRow, "status" | "eventId" | Times>> & Never<"status" | "eventId" | Times>

/** What changes in the rows of many people at once. A status, or another event, brings its times. */
export type EveryonesUpdate = Partial<Omit<AttendeeRow, "status" | "eventId" | Times>> &
  (
    | (Never<"status"> & Partial<Pick<AttendeeRow, "busyFrom" | "busyTo">>)
    | Pick<AttendeeRow, "status" | "busyFrom" | "busyTo">
  ) &
  (Never<"eventId" | "startTime"> | { eventId: string; startTime: Date })

/** The same change to the rows of everyone in some events who has one of some statuses, besides a few. */
type ForEveryone = {
  eventIds: Set<string>
  except: Set<string>
  where: readonly Where[]
  update: Partial<AttendeeRow>
}

/** An event, with what it uses. */
export type UsesResources = Pick<LoadedEvent, "event" | "resourceIds">

/** Some resources that several events don't use any more, or several of what else has them. */
type Unlinked = { model: string; field: string; ids: Set<string>; resourceIds: readonly string[] }

/** A row whose time to answer is up, and that still says it keeps someone busy. */
export type RanOut = Pick<AttendeeRow, "id" | "userId" | "eventId" | "busyFrom" | "busyTo">

/**
 * What a change read of when people are busy. It's only kept for those whose number was read before, so nothing that
 * changes later is missed.
 */
export type KnownDays = {
  /** The last number each person has, counting the ones this change takes. */
  numbers: Map<string, number>
  /** The requests that nobody answered in time, around a stretch of time, for each person. */
  ranOut: Map<string, { time: Range; rows: readonly RanOut[] }>
}

/** Something nobody else may have, such as a number. When someone took it first, a change is worked out again. */
type Claim = { model: string; where: Where[] }

/**
 * A change, put together in memory and saved in one batch: its rows, its log and its messages. It changes the rows it's
 * given, so what's read from them afterwards is what will be saved.
 */
export type Draft = KnownDays & {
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
  /** The rows that what this change saves points to, and that someone could delete meanwhile. */
  needs: { model: string; id: string }[]
  /** The people whose number this change took. */
  numbered: Set<string>
  /** The people whose time was only held, and is theirs for longer now, in events that go on without them. */
  kept: Set<string>
  /** The events, series and resources that this change took a number of. */
  counted: Set<string>
  /** The dates of a series that move, end or come back, also when only their end moves. */
  redated: Set<EventRow>
  /**
   * The events that get other resources, or that take theirs to another time, by their ids. Each has the resources that
   * have to be free for it still, which `settleResources` looks at before anything is saved.
   */
  taking: Map<string, { loaded: UsesResources; resourceIds: Set<string> }>
  /** What was read of some resources. Everything in a change goes by the same. */
  resources: KnownResources
  /** What events, series and event types don't use any more. */
  unlinked: Unlinked[]
  /** Where people join, leave or wait, so a place can be free there for whoever is next. By their ids. */
  waitedFor: { events: Map<string, LoadedEvent>; series: Map<string, LoadedSeries> }
  /** Whether nobody did this, or core would credit it to whoever makes the change. */
  isNobodys: boolean
}

/** Makes a rule's part of someone's change. */
export const byRule = (draft: Draft, rule: EndingRule): Draft => ({
  ...draft,
  by: { changedBy: rule, userId: null },
  isNobodys: true
})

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
    needs: [],
    numbers: new Map(),
    ranOut: new Map(),
    numbered: new Set(),
    kept: new Set(),
    counted: new Set(),
    redated: new Set(),
    taking: new Map(),
    resources: { rows: new Map(), days: new Map() },
    unlinked: [],
    waitedFor: { events: new Map(), series: new Map() },
    isNobodys: false
  }
}

export function create<Row extends AnyRow>(draft: Draft, model: string, row: Row): Row {
  const rows = draft.created.get(model) ?? new Set()
  draft.created.set(model, rows.add(row))
  return row
}

/** The rows of a table that a change made or changed so far. */
export function rowsIn<Row extends AnyRow>({ created, updated }: Draft, model: string): Row[] {
  const changed = [...updated].filter(([, one]) => one.model === model).map(([row]) => row)
  return [...(created.get(model) ?? []), ...changed] as Row[]
}

/** Changes a row that was read, or one this change makes. */
export function change<Row extends AnyRow>(draft: Draft, model: string, row: Row, update: Partial<Row>): void {
  Object.assign(row, update)
  if (!draft.created.get(model)?.has(row)) {
    const known = draft.updated.get(row)
    draft.updated.set(row, { model, update: { ...known?.update, ...update } })
  }
}

/** Says that an event uses some of its resources at a time that's new to it, so each has to be free then. */
export function takeResources(draft: Draft, loaded: UsesResources, resourceIds: readonly string[]): void {
  const taking = draft.taking.get(loaded.event.id)?.resourceIds ?? new Set()
  resourceIds.forEach((id) => taking.add(id))
  draft.taking.set(loaded.event.id, { loaded, resourceIds: taking })
}

/**
 * What a change can say of an event, apart from when it is and that it's on. Its resources have to be free for that.
 */
type EventUpdate = Partial<Omit<EventRow, "status" | "startTime" | "endTime">> &
  Never<"startTime" | "endTime"> & { status?: "cancelled" }

/** Changes an event that stays where it is, or cancels it. */
export function changeEvent(draft: Draft, event: EventRow, update: EventUpdate): void {
  if (event.seriesId !== null && update.status !== undefined) {
    draft.redated.add(event)
  }
  change(draft, eventModel, event, { ...update, updatedAt: draft.engine.now })
}

/**
 * Changes an event and when it is, or brings it back. What it uses has to be free then. When it starts at another time,
 * the rows of everyone in it say so too, also of whoever left. Those of a series follow a part at a time, with
 * `bringStart`.
 */
export function placeEvent(
  draft: Draft,
  loaded: UsesResources,
  update: Partial<EventRow>,
  { isPartOfMany = false }: { isPartOfMany?: boolean } = {}
): void {
  const { event } = loaded
  const { status, startTime = event.startTime, endTime = event.endTime } = update
  const isLater = startTime.getTime() !== event.startTime.getTime()
  const isMoved = isLater || endTime.getTime() !== event.endTime.getTime()
  if (isLater && !isPartOfMany) {
    addForEveryone(draft, event.id, { where: [], except: [], update: { startTime } })
  }
  if (event.seriesId !== null && (status !== undefined || isMoved)) {
    draft.redated.add(event)
  }
  if (isMoved || (status === "scheduled" && event.status !== status)) {
    takeResources(draft, loaded, loaded.resourceIds)
  }
  change(draft, eventModel, event, { ...update, updatedAt: draft.engine.now })
}

export function changeSeries(draft: Draft, series: SeriesRow, update: Partial<SeriesRow>): void {
  change(draft, seriesModel, series, { ...update, updatedAt: draft.engine.now })
}

/**
 * Changes a row of someone in an event. When their time was only held until a moment, and is theirs for longer now,
 * someone else can count on it being free from that moment on. Whoever does ends the event with it, which takes the
 * event's number as this does, so only one of the two gets through. An event that goes on without them isn't ended. Then
 * this takes a number of theirs, like a time that's new to them.
 */
export function changeHeld(
  draft: Draft,
  row: AttendeeRow,
  update: Partial<AttendeeRow>,
  /** Whether the event is over as well when their time to answer is, which it always is for a host. */
  { endsEvent = row.role === "host" }: { endsEvent?: boolean } = {}
): void {
  const { userId, busyFrom, answerBy } = { ...row, ...update }
  const isNew = draft.created.get(attendeeModel)?.has(row) === true
  const wasHeld = !isNew && !endsEvent && row.busyFrom !== null && row.answerBy !== null
  if (wasHeld && userId !== null && busyFrom !== null && (answerBy === null || answerBy > row.answerBy!)) {
    draft.kept.add(userId)
  }
  change(draft, attendeeModel, row, { ...update, updatedAt: draft.engine.now })
}

export function changePlace(draft: Draft, row: AttendeeRow, update: PlaceUpdate): void {
  changeHeld(draft, row, update)
}

export function changeBooking(draft: Draft, booking: BookingRow, update: Partial<BookingRow>): void {
  change(draft, bookingModel, booking, { ...update, updatedAt: draft.engine.now })
}

/**
 * Changes the rows of everyone in an event that some conditions find. Events that change in the same way share a
 * statement, so a series with a date each week is cancelled in as many as a call.
 */
export function changeForEveryone(
  draft: Draft,
  eventId: string,
  change: { where: readonly Where[]; except: readonly string[]; update: EveryonesUpdate }
): void {
  addForEveryone(draft, eventId, change)
}

function addForEveryone(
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

/** Changes the rows of some people that a few conditions find, before anything else in a change. */
export function changePlaces(draft: Draft, where: Where[], update: EveryonesUpdate): void {
  draft.first.push({ type: "updateMany", model: attendeeModel, where, update })
}

/** Says in some rows of a date of a series when it starts now. */
export function bringStart(draft: Draft, { startTime }: EventRow, placeIds: string[]): void {
  const where: Where[] = [{ field: "id", operator: "in", value: placeIds }]
  draft.first.push({ type: "updateMany", model: attendeeModel, where, update: { startTime } })
}

/** Says that a row has to be there still when this is saved, since something in this change points to it. */
export function need(draft: Draft, model: string, id: string): void {
  if (!draft.needs.some((one) => one.id === id && one.model === model)) {
    draft.needs.push({ model, id })
  }
}

/** Says that a value is this change's alone, such as an idempotency key. */
export function claim(draft: Draft, model: string, where: Where[]): void {
  draft.claims.push({ model, where })
}

/**
 * Takes some resources off an event, or what else has them. A year of dates that lose the same ones take one statement.
 */
export function unlink(
  { unlinked }: Draft,
  { model, field, id, resourceIds }: Omit<Unlinked, "ids"> & { id: string }
): void {
  const same = unlinked.find((one) => one.model === model && one.resourceIds.join() === resourceIds.join())
  if (same) {
    same.ids.add(id)
  } else {
    unlinked.push({ model, field, ids: new Set([id]), resourceIds })
  }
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
 * Takes a resource's next number, so two changes that want it for one time can't both have it. The entry goes with the
 * event or the series that it's for.
 */
export function logResource(draft: Draft, resource: ResourceRow, usedBy: { eventId: string } | { seriesId: string }) {
  const lastNumber = resource.lastNumber + 1
  change(draft, resourceModel, resource, { lastNumber })
  const isClaimed = !draft.counted.has(resource.id)
  draft.counted.add(resource.id)
  log(draft, `resource:${resource.id}:${lastNumber}`, { type: "used", ...usedBy }, { isClaimed })
}

/** The most bytes in one message. Queues and webhooks often stop at a megabyte. */
const largestMessage = 900_000

const sizeOf = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length

/** A message with very many people or events, in parts that aren't too large. Each is about the same thing. */
function inParts<Data>(data: Data): Data[] {
  if (typeof data !== "object" || data === null || sizeOf(data) <= largestMessage) {
    return [data]
  }
  const lists = Object.entries(data).filter(([, list]) => Array.isArray(list) && list.length > 1)
  const [longest] = lists
    .map(([name, list]) => ({ name, list: list as unknown[], size: sizeOf(list) }))
    .sort((a, b) => b.size - a.size)
  if (!longest) {
    return [data]
  }
  const { name, list } = longest
  const room = largestMessage - sizeOf({ ...data, [name]: [] })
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
  return parts.map((part) => ({ ...data, [name]: part }))
}

type SendOptions = { availableAt?: Date | undefined; isInternal?: boolean }

/** Adds a message for the app, or an internal one for scheduling itself. */
export function send<const Type extends keyof SentMessages>(
  draft: Draft,
  type: Type,
  data: SentMessages[Type],
  options?: SendOptions
): void {
  sendJson(draft, type, asDelivered<Type>(data), options)
}

/** A message's data as every subscriber gets it, whether it's delivered now or read back later. */
function asDelivered<Type extends keyof SentMessages>(data: SentMessages[Type]): SentData[Type] {
  const text = JSON.stringify(data)
  return JSON.parse(text)
}

/** Adds a message whose data is JSON already, such as one that was kept with a change. */
export function sendJson<const Type extends keyof SentData>(
  draft: Draft,
  type: Type,
  data: SentData[Type],
  { availableAt, isInternal = false }: SendOptions = {}
): void {
  const isNobodys = isInternal || draft.isNobodys
  for (const part of inParts(data)) {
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
    ...draft.unlinked.map(({ model, field, ids, resourceIds }): WriteOperation => ({
      type: "deleteMany",
      model,
      where: [
        { field, operator: "in", value: [...ids] },
        { field: "resourceId", operator: "in", value: resourceIds }
      ]
    })),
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
