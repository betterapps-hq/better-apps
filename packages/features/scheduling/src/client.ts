// The browser half of scheduling, for any framework: a store of what's been read, and the calls that change it. It
// imports nothing that only a server needs.
import type { BetterApp } from "better-apps"
import {
  BetterAppsClientError,
  createQueryStore,
  queryKey,
  type QueryData as Answer,
  type QueryRead as Read,
  type QueryState as SchedulingState,
  type BetterAppsClient,
  type CallOptions,
  type Store
} from "better-apps/client"
import { accessKey } from "./accessKey.js"
import type { SchedulingFeature } from "./feature.js"
import type { Viewer } from "./records.js"

export type { When } from "./callInputs.js"
export { groupByDay, type SlotDay } from "./groupByDay.js"
export { hoursOn, type HoursOnDate } from "./hoursOn.js"
export { defaultLimits, type SchedulingLimits } from "./limits.js"
export { previewDates, type PreviewDatesInput } from "./previewDates.js"
export { schedulingSubjectTypes } from "./subjectTypes.js"

type Api = BetterAppsClient<BetterApp<readonly [SchedulingFeature]>>["scheduling"]

// An app typed only as `BetterApp` could have any schemas.
type ApiOf<App> = BetterAppsClient<App> extends { scheduling: infer Own } ? Own : Api

type CallName = keyof Api

/** What a call takes, typed by the app's own schemas. */
export type InputOf<App, Name extends CallName> =
  ApiOf<App> extends { [Each in Name]: (input: infer Input, options?: CallOptions) => unknown } ? Input : never

/** What someone can do, and whether they host. */
export type ShownViewer = Viewer & { isHost: boolean }

type WithIsHost<Answer> = Answer extends { viewer: Viewer } ? Omit<Answer, "viewer"> & { viewer: ShownViewer } : Answer

/** A call's answer in a browser, where each date is ISO text and each `viewer` has `isHost`. */
export type OutputOf<App, Name extends CallName> =
  ApiOf<App> extends { [Each in Name]: (...args: never[]) => Promise<infer Output> }
    ? WithIsHost<{
        [Key in keyof Output]: Output[Key] extends (infer Row)[] ? WithIsHost<Row>[] : Output[Key]
      }>
    : never

const reads = [
  "getAvailability",
  "listBusyTimes",
  "getBooking",
  "listBookings",
  "getEvent",
  "listEvents",
  "listAttendees",
  "listSeriesAttendees",
  "getSeries",
  "listSeries",
  "getEventType",
  "listEventTypes",
  "listSchedules",
  "getSchedule"
] as const satisfies readonly CallName[]

/** The calls that only read. The store has their answers. */
export type ReadName = (typeof reads)[number]

/** The lists that come a page at a time. */
export type PagedName =
  | "listBookings"
  | "listEvents"
  | "listAttendees"
  | "listSeriesAttendees"
  | "listSeries"
  | "listEventTypes"

/** The calls that change something. */
export type WriteName = Exclude<CallName, ReadName>

/** What a read takes. The store adds a list's `cursor`. */
export type ReadInput<App, Name extends ReadName> = Name extends PagedName | "listBusyTimes"
  ? Omit<NonNullable<InputOf<App, Name>>, "cursor">
  : NonNullable<InputOf<App, Name>>

export type { Read, SchedulingState }

export type SchedulingClient<App = BetterApp> = {
  store: Store<SchedulingState>
  /** What the store has of a read, or `undefined` before it's first asked for. */
  find<Name extends ReadName>(name: Name, input: ReadInput<App, Name>): Read<OutputOf<App, Name>> | undefined
  /** Loads something into the store. A list that's longer than a page keeps its length. Any error is in the store. */
  load<Name extends ReadName>(name: Name, input: ReadInput<App, Name>): Promise<void>
  /** Adds the next page to a list. Any error is in the store. */
  loadMore<Name extends PagedName>(name: Name, input: ReadInput<App, Name>): Promise<void>
  /**
   * Keeps something current while it's on screen: loads it now unless the store has it, and again after each change.
   * Returns a function that says it's gone.
   */
  show<Name extends ReadName>(name: Name, input: ReadInput<App, Name>): () => void
  /** Makes a change, then loads again whatever is on screen. The same change twice at once is made once. */
  write<Name extends WriteName>(name: Name, input: InputOf<App, Name>): Promise<OutputOf<App, Name>>
  /** Loads again whatever is on screen, such as when a live update says that something changed. */
  refresh(): void
  /** Forgets everything, such as when someone signs out. Calls on their way fail with `ABORTED`. */
  reset(): void
}

/** Where the store has a read. The order of the input's fields doesn't matter. */
export function readKey(name: ReadName, input: object): string {
  return queryKey(name, input)
}

type Row = { id?: string; viewer?: Viewer }
type Rows = "bookings" | "events" | "attendees" | "series" | "eventTypes" | "schedules"

const pagedRows: Partial<Record<ReadName, Rows>> = {
  listBookings: "bookings",
  listEvents: "events",
  listAttendees: "attendees",
  listSeriesAttendees: "attendees",
  listSeries: "series",
  listEventTypes: "eventTypes"
}

const addIsHost = <Shown extends object>(shown: Shown): Shown => {
  const { viewer } = shown as Row
  return viewer ? { ...shown, viewer: { ...viewer, isHost: viewer.role === "host" } } : shown
}

/** Adds `isHost` to the answer's own `viewer`, or to the one of each row in a list. */
function toShown(answer: unknown): Answer {
  const shown = addIsHost((answer ?? {}) as Answer)
  // `series` is a list, or the only one.
  const rows = Object.entries(shown).filter((entry): entry is [string, Row[]] => Array.isArray(entry[1]))
  return { ...shown, ...Object.fromEntries(rows.map(([name, list]) => [name, list.map(addIsHost)])) }
}

/** What a read would say now that a change has answered, until it's loaded again. */
function follow(data: Answer, changed: Answer): Answer {
  const next = { ...data }
  for (const [one, many] of [
    ["booking", "bookings"],
    ["event", "events"],
    ["series", "series"],
    ["eventType", "eventTypes"],
    ["schedule", "schedules"]
  ] as const) {
    const record = changed[one] as Row | undefined
    if (!record) {
      continue
    }
    const { events, viewer } = changed
    const shown = data[one] as Row | undefined
    if (shown?.id === record.id && (viewer || !data.viewer)) {
      Object.assign(next, { [one]: record }, viewer ? { viewer } : {}, one === "booking" ? { events } : {})
    }
    const rows = data[many]
    if (Array.isArray(rows) && (one === many || !data[one])) {
      next[many] = (rows as Answer[]).map((row) => {
        // A booking is beside its events in a list, and the others are the row itself.
        const isSame = (one === "booking" ? (row.booking as Row) : (row as Row)).id === record.id
        if (!isSame || (!viewer && row.viewer)) {
          return row
        }
        return one === "booking" ? { booking: record, events, viewer } : { ...record, ...(viewer ? { viewer } : {}) }
      })
    }
  }
  const { attendees: marked } = changed
  if (Array.isArray(marked) && Array.isArray(data.attendees)) {
    next.attendees = (data.attendees as Row[]).map((row) => (marked as Row[]).find(({ id }) => id === row.id) ?? row)
  }
  return next
}

/** Whether nobody knows if the call was carried out, as when the connection drops. */
const isUnanswered = (error: unknown) =>
  !(error instanceof BetterAppsClientError) || error.status === 0 || error.status >= 500

const idFields = ["eventId", "seriesId", "bookingId", "eventTypeId", "scheduleId"] as const

/** What a change is about, for `pending`. Something new has no id yet, so it goes by the name of its call. */
function idsOf(name: WriteName, input: Answer): string[] {
  const ids = [
    ...idFields.flatMap((field) => (typeof input[field] === "string" ? [input[field]] : [])),
    ...(name === "markAttendance" ? (input.attendees as { bookingId: string }[]).map(({ bookingId }) => bookingId) : [])
  ]
  return ids.length > 0 ? ids : [name]
}

function createClientFor(api: Record<CallName, (input: unknown, options: CallOptions) => Promise<unknown>>) {
  /** The id that each booking was sent with, until there's an answer to it. */
  const idempotencyKeys = new Map<string, string>()
  /** The key a booking got when its address changed, by the one it had before. */
  const newKeys = new Map<string, string>()
  /** The key that opens a booking now. A page that still has its first one can be several behind. */
  const currentKey = (key: string): string => {
    const next = newKeys.get(key)
    return next === undefined ? key : currentKey(next)
  }

  /** Makes a call, with the key that opens the booking now. */
  const send = async (name: CallName, input: Answer, signal: AbortSignal) => {
    const key = input.key as string | undefined
    const answer = await api[name](key === undefined ? input : { ...input, key: currentKey(key) }, { signal })
    return toShown(answer)
  }

  /** Reads all of the time that was asked about, since a page with only some of it would show rooms as free. */
  async function readBusyTimes(input: Answer, signal: AbortSignal): Promise<Answer> {
    const busyTimes: unknown[] = []
    let cursor: unknown
    do {
      const page = await send("listBusyTimes", { ...input, ...(cursor ? { cursor } : {}) }, signal)
      busyTimes.push(...(page.busyTimes as unknown[]))
      cursor = page.cursor
    } while (cursor)
    return { busyTimes, cursor: null }
  }

  const { write, reset, invalidate, ...queries } = createQueryStore<ReadName, Answer>({
    accessKey,
    read(name, input, signal) {
      return name === "listBusyTimes" ? readBusyTimes(input, signal) : send(name, input, signal)
    },
    page(name, input) {
      const rows = pagedRows[name]
      // A calendar needs everything in its week.
      const all = name === "listEvents" && input.from !== undefined && input.to !== undefined
      return rows ? { rows, all, idOf: idOfRow } : undefined
    }
  })

  async function sendWrite(name: WriteName, input: Answer, key: string, signal: AbortSignal): Promise<Answer> {
    if (name === "book" && !idempotencyKeys.has(key)) {
      idempotencyKeys.set(key, crypto.randomUUID())
    }
    const idempotencyKey = idempotencyKeys.get(key)
    const sentKey = typeof input.key === "string" ? currentKey(input.key) : null
    try {
      const answer = await send(name, { ...(idempotencyKey ? { idempotencyKey } : {}), ...input }, signal)
      if (!signal.aborted) {
        idempotencyKeys.delete(key)
        if (typeof answer.key === "string" && sentKey !== null && answer.key !== sentKey) {
          newKeys.set(sentKey, answer.key)
        }
        invalidate((data) => follow(data, answer))
      }
      return answer
    } catch (error) {
      if (!signal.aborted && !isUnanswered(error)) {
        idempotencyKeys.delete(key)
      }
      throw error
    }
  }

  return {
    ...queries,
    write(name: WriteName, input: Answer) {
      const key = JSON.stringify([name, input])
      return write(key, idsOf(name, input), (signal) => sendWrite(name, input, key, signal))
    },
    refresh: () => invalidate(),
    reset() {
      idempotencyKeys.clear()
      newKeys.clear()
      reset()
    }
  }
}

const idOfRow = (row: Row) => row.id ?? (row as { booking?: Row }).booking?.id

const clients = new WeakMap<object, SchedulingClient<never>>()

/**
 * The scheduling store of a Better Apps client. Each client has one, so asking again, as the hooks do, returns the same.
 * Pass `typeof app` as the client's type for the app's own schemas.
 */
export function createSchedulingClient<App = BetterApp>(client: BetterAppsClient<App>): SchedulingClient<App> {
  let scheduling = clients.get(client)
  if (!scheduling) {
    // The store doesn't know the app's schemas. Its types do.
    scheduling = createClientFor((client as unknown as { scheduling: never }).scheduling) as never
    clients.set(client, scheduling)
  }
  return scheduling as unknown as SchedulingClient<App>
}
