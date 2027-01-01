// The browser half of scheduling, for any framework: a store of what's been read, and the calls that change it. It
// imports nothing that only a server needs.
import type { BetterApp } from "better-apps"
import {
  BetterAppsClientError,
  createStore,
  largestPage,
  pageSize,
  type BetterAppsClient,
  type CallOptions,
  type Store
} from "better-apps/client"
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

/** One read, as the store has it. */
export type Read<Answer = unknown> = {
  /** `ready` once there's something to show, also while it loads again. */
  state: "loading" | "ready" | "error"
  /** The latest answer. A list has every page that was loaded. It stays when loading it again fails. */
  data: Answer | null
  /** Why it last failed. */
  error: Error | null
  isLoading: boolean
  /** Whether something may have changed since. */
  isStale: boolean
}

export type SchedulingState = {
  /** By `readKey`. */
  reads: Readonly<Record<string, Read>>
  /** What's being changed or booked now, as the ids of bookings, events, series, attendees, event types and schedules. */
  pending: readonly string[]
  /** Goes up with each `reset()`, when someone else signs in. */
  person: number
}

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
  const fields = Object.entries(input).filter(([, value]) => value !== undefined)
  return JSON.stringify([name, Object.fromEntries(fields.sort(([a], [b]) => (a < b ? -1 : 1)))])
}

type Answer = Record<string, unknown>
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

const missing: Read = { state: "loading", data: null, error: null, isLoading: false, isStale: true }

const refusals: readonly string[] = ["UNAUTHENTICATED", "FORBIDDEN", "NOT_FOUND"]

/** Whether the server said they can't see it, rather than failing to answer. */
const isRefusal = (error: unknown) => error instanceof BetterAppsClientError && refusals.includes(error.code)

/** Whether nobody knows if the call was carried out, as when the connection drops. */
const isUnanswered = (error: unknown) =>
  !(error instanceof BetterAppsClientError) || error.status === 0 || error.status >= 500

const toError = (error: unknown) => (error instanceof Error ? error : new Error(String(error)))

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
  const store = createStore<SchedulingState>({ reads: {}, pending: [], person: 0 })
  /** Cancelled by a reset, so a call that waits for its headers never goes out as the next person. */
  let calls = new AbortController()
  /** The latest call for each read. The answer of any other is out of date. */
  const latest = new Map<string, { call: Promise<void>; isMore: boolean }>()
  const shown = new Map<string, number>()
  const writes = new Map<string, Promise<Answer>>()
  /** The id that each booking was sent with, until there's an answer to it. */
  const idempotencyKeys = new Map<string, string>()
  /** The key a booking got when its address changed, by the one it had before. */
  const newKeys = new Map<string, string>()
  /** The key that opens a booking now. A page that still has its first one can be several behind. */
  const currentKey = (key: string): string => {
    const next = newKeys.get(key)
    return next === undefined ? key : currentKey(next)
  }

  const readAt = (key: string) => store.getSnapshot().reads[key]
  const put = (key: string, change: Partial<Read>) =>
    store.setState((state) => ({
      ...state,
      reads: { ...state.reads, [key]: { ...(state.reads[key] ?? missing), ...change } }
    }))

  /** Makes a call, with the key that opens the booking now. */
  const send = async (name: CallName, input: Answer, signal: AbortSignal) => {
    const key = input.key as string | undefined
    const answer = await api[name](key === undefined ? input : { ...input, key: currentKey(key) }, { signal })
    return toShown(answer)
  }

  /** Reads one page of a list after another, until it has a full page, and as many as were there before. */
  async function readPages(name: ReadName, rows: Rows, input: Answer, held: Answer | null, isMore: boolean) {
    const { signal } = calls
    const before = (held?.[rows] ?? []) as Row[]
    // A calendar needs everything in its week.
    const isWhole = name === "listEvents" && input.from !== undefined && input.to !== undefined
    const firstPage = (input.limit as number | undefined) ?? pageSize
    const wanted = isWhole ? Infinity : Math.max(before.length, firstPage)
    let cursor = isMore ? held?.cursor : undefined
    // What's about the whole list, such as its counts, comes with the first page.
    let whole = isMore ? held : null
    const found: Row[] = isMore ? [...before] : []
    for (;;) {
      const left = isMore ? 0 : wanted - found.length
      const limit = left > firstPage ? { limit: Math.min(largestPage, left) } : {}
      const page = await send(name, { ...input, ...limit, ...(cursor ? { cursor } : {}) }, signal)
      const has = new Set(found.map(idOfRow))
      found.push(...(page[rows] as Row[]).filter((row) => !has.has(idOfRow(row))))
      cursor = page.cursor
      whole ??= page
      if (!cursor || isMore || found.length >= wanted) {
        return { ...whole, cursor, [rows]: found }
      }
    }
  }

  /** Reads all of the time that was asked about, since a page with only some of it would show rooms as free. */
  async function readBusyTimes(input: Answer): Promise<Answer> {
    const { signal } = calls
    const busyTimes: unknown[] = []
    let cursor: unknown
    do {
      const page = await send("listBusyTimes", { ...input, ...(cursor ? { cursor } : {}) }, signal)
      busyTimes.push(...(page.busyTimes as unknown[]))
      cursor = page.cursor
    } while (cursor)
    return { busyTimes, cursor: null }
  }

  async function read(name: ReadName, input: Answer, held: Answer | null, isMore: boolean): Promise<Answer> {
    const rows = pagedRows[name]
    if (rows) {
      return readPages(name, rows, input, held, isMore)
    }
    return name === "listBusyTimes" ? readBusyTimes(input) : send(name, input, calls.signal)
  }

  async function loadKey(key: string, { isMore = false } = {}): Promise<void> {
    const [name, input] = JSON.parse(key) as [ReadName, Answer]
    const held = (readAt(key)?.data ?? null) as Answer | null
    put(key, { state: held ? "ready" : "loading", error: null, isLoading: true, isStale: false })
    const call: Promise<void> = read(name, input, held, isMore).then(
      (data) => settle({ state: "ready", data }),
      (error: unknown) => settle({ state: "error", error: toError(error), ...(isRefusal(error) ? { data: null } : {}) })
    )
    const settle = (change: Partial<Read>) => {
      if (latest.get(key)?.call === call) {
        latest.delete(key)
        put(key, { ...change, isLoading: false })
      }
    }
    latest.set(key, { call, isMore })
    await call
  }

  /** Loads it unless the store has it, or has asked for it. */
  const ensure = (key: string) => {
    const read = readAt(key)
    if (!latest.has(key) && (!read || read.isStale)) {
      void loadKey(key)
    }
  }

  /** Says that anything may have changed, and drops the answers on their way. What's on screen loads again. */
  function outdate(changed?: Answer) {
    latest.clear()
    store.setState((state) => ({
      ...state,
      reads: Object.fromEntries(
        Object.entries(state.reads).map(([key, read]) => [
          key,
          {
            ...read,
            data: changed && read.data ? follow(read.data as Answer, changed) : read.data,
            isLoading: false,
            isStale: true
          }
        ])
      )
    }))
    Array.from(shown.keys()).forEach(ensure)
  }

  async function sendWrite(name: WriteName, input: Answer, key: string): Promise<Answer> {
    const { signal } = calls
    const ids = idsOf(name, input)
    const setPending = (change: (pending: readonly string[]) => readonly string[]) =>
      store.setState((state) => ({ ...state, pending: change(state.pending) }))
    setPending((pending) => [...pending, ...ids])
    if (name === "book" && !idempotencyKeys.has(key)) {
      idempotencyKeys.set(key, crypto.randomUUID())
    }
    const idempotencyKey = idempotencyKeys.get(key)
    const sentKey = typeof input.key === "string" ? currentKey(input.key) : null
    try {
      const answer = await send(name, { ...(idempotencyKey ? { idempotencyKey } : {}), ...input }, signal)
      idempotencyKeys.delete(key)
      if (typeof answer.key === "string" && sentKey !== null && answer.key !== sentKey) {
        newKeys.set(sentKey, answer.key)
      }
      outdate(answer)
      return answer
    } catch (error) {
      if (!signal.aborted) {
        if (!isUnanswered(error)) {
          idempotencyKeys.delete(key)
        }
        // It was often refused because what's on screen is out of date, such as when someone else took the time.
        if (!(error instanceof BetterAppsClientError && error.code === "INVALID_INPUT")) {
          outdate()
        }
      }
      throw error
    } finally {
      if (!signal.aborted) {
        // A reset may already have started the same write for the next person.
        writes.delete(key)
        setPending((pending) => {
          const left = [...pending]
          ids.forEach((id) => left.splice(left.indexOf(id), 1))
          return left
        })
      }
    }
  }

  return {
    store,
    find: (name: ReadName, input: object) => readAt(readKey(name, input)),
    async load(name: ReadName, input: object) {
      const key = readKey(name, input)
      // A change drops the answers on their way, so then there may be nothing yet.
      do {
        await loadKey(key)
      } while (readAt(key)?.state === "loading" && !latest.has(key))
    },
    async loadMore(name: ReadName, input: object) {
      const key = readKey(name, input)
      const { signal } = calls
      // Share a page already on its way. A refresh can replace the cursor, so wait for its answer first.
      let pending = latest.get(key)
      while (pending) {
        if (pending.isMore) {
          return pending.call
        }
        await pending.call
        if (signal.aborted || readAt(key)?.state === "error") {
          return
        }
        pending = latest.get(key)
      }
      if ((readAt(key)?.data as Answer | null | undefined)?.cursor) {
        await loadKey(key, { isMore: true })
      }
    },
    show(name: ReadName, input: object) {
      const key = readKey(name, input)
      shown.set(key, (shown.get(key) ?? 0) + 1)
      ensure(key)
      return () => {
        const left = (shown.get(key) ?? 1) - 1
        if (left > 0) {
          shown.set(key, left)
          return
        }
        shown.delete(key)
        // Nothing keeps it current now. What shows it again in the same update takes it over as it is.
        queueMicrotask(() => {
          if (!shown.has(key) && readAt(key)) {
            put(key, { isStale: true })
          }
        })
      }
    },
    async write(name: WriteName, input: object) {
      const key = JSON.stringify([name, input])
      const going = writes.get(key) ?? sendWrite(name, input as Answer, key)
      writes.set(key, going)
      return going
    },
    refresh: () => outdate(),
    reset() {
      calls.abort()
      calls = new AbortController()
      for (const held of [latest, writes, idempotencyKeys, newKeys]) {
        held.clear()
      }
      store.setState(({ person }) => ({ reads: {}, pending: [], person: person + 1 }))
      Array.from(shown.keys()).forEach(ensure)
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
