// A test app where people book time with Maya and Theo at a studio, and with Hal, who works alone. An `audit` feature
// records every message it's delivered, and what it hears of those that say which organization they're about. A `links`
// feature lets a request open the links its `x-links` header lists, the way a short link does.
import { AsyncLocalStorage } from "node:async_hooks"
import { testIdentity, type TestDatabase, type TestUser } from "@better-apps/testing"
import {
  createBetterApps,
  defineFeature,
  type BetterAppsEvent,
  type DatabaseAdapter,
  type DatabaseAdapterFactory,
  type EventHandler,
  type OrgEvent
} from "better-apps"
import { afterEach, beforeEach, vi } from "vite-plus/test"
import type { MaybeSchema } from "../src/data.js"
import { schedulingEvents } from "../src/events.js"
import { scheduling, type SchedulingOptions, type WeeklyHours } from "../src/index.js"
import { countsQueries, onStatement, openDatabase, readAtOnce } from "./databases.js"

export const users = [
  { id: "maya", name: "Maya Chen", email: "maya@acme.test", emailVerified: true, orgId: "acme", roles: ["teacher"] },
  { id: "theo", name: "Theo Park", email: "theo@acme.test", emailVerified: true, orgId: "acme", roles: ["teacher"] },
  { id: "priya", name: "Priya Shah", email: "priya@acme.test", emailVerified: true, orgId: "acme", roles: ["desk"] },
  { id: "ada", name: "Ada Admin", email: "ada@acme.test", emailVerified: true, orgId: "acme", roles: ["admin"] },
  { id: "gus", name: "Gus Globex", email: "gus@globex.test", emailVerified: true, orgId: "globex", roles: ["admin"] },
  // Someone who works alone, without an organization.
  { id: "hal", name: "Hal Host", email: "hal@solo.test", emailVerified: true, orgId: null, roles: [] },
  { id: "sam", name: "Sam Reyes", email: "Sam@client.test", emailVerified: true, orgId: null, roles: [] },
  // Someone who says they have Sam's address, which nobody has checked.
  { id: "eve", name: "Eve", email: "sam@client.test", emailVerified: false, orgId: null, roles: [] },
  { id: "nina", name: "Nina New", email: "nina@client.test", emailVerified: true, orgId: null, roles: [] },
  { id: "anon", anonymous: true, orgId: null, roles: [] }
] as const satisfies readonly TestUser[]

export type UserId = (typeof users)[number]["id"]

/** Someone without an account, who types who they are. */
export const visitor = { name: "Vic Visitor", email: "vic@client.test" } as const

export const weekdays: WeeklyHours = {
  MO: [["09:00", "17:00"]],
  TU: [["09:00", "17:00"]],
  WE: [["09:00", "17:00"]],
  TH: [["09:00", "17:00"]],
  FR: [["09:00", "17:00"]]
}

/** The same hours on every day of the week. */
export const everyDay = (...ranges: [string, string][]): WeeklyHours =>
  Object.fromEntries(["MO", "TU", "WE", "TH", "FR", "SA", "SU"].map((day) => [day, ranges]))

/** Stops the clock on a Monday morning for each test in a file, so only `after` moves it. */
export function stopTheClock(now = "2027-01-04T08:00:00.000Z"): void {
  beforeEach(() => void vi.useFakeTimers({ now: new Date(now), toFake: ["Date"] }))
  afterEach(() => void vi.useRealTimers())
}

export const at = (text: string): Date => new Date(`${text}:00.000Z`)

/** Someone who isn't signed in. Without a request, a call is the app's own server's. */
export const guest = { request: new Request("https://app.test/") }

type Link = { subjectType: string; subjectId: string; canBook?: boolean }

/** A request from someone who opened links. */
export function visit(links: readonly Link[], headers: Record<string, string> = {}): Request {
  return new Request("https://app.test/", { headers: { ...headers, "x-links": JSON.stringify(links) } })
}

const links = defineFeature({
  id: "links",
  grants: {
    getShares: (checks) =>
      checks.map(({ subjectType, subjectId, request }) =>
        (JSON.parse(request.headers.get("x-links") ?? "[]") as Link[])
          .filter((link) => link.subjectType === subjectType && link.subjectId === subjectId)
          .map(({ canBook = false }) => ({ metadata: { canBook }, person: null }))
      )
  }
})

type Around = {
  before: (method: string) => Promise<void> | void
  after?: () => Promise<void>
}

/** A database that runs something before each read and write, and after it. */
function around(database: DatabaseAdapterFactory, { before, after }: Around): DatabaseAdapterFactory {
  return (options) => {
    const adapter = database(options)
    return new Proxy(adapter, {
      get(target, name, receiver) {
        const value: unknown = Reflect.get(target, name, receiver)
        return typeof value === "function"
          ? async (...args: unknown[]) => {
              await before(String(name))
              const result: unknown = await (value as (...given: unknown[]) => unknown).apply(target, args)
              await after?.()
              return result
            }
          : value
      }
    }) as DatabaseAdapter
  }
}

/**
 * Lets every read and write wait a random number of turns, so what different people do is mixed up. Now and then one is
 * held up for so long that others get several things done meanwhile.
 */
export function shuffled(database: DatabaseAdapterFactory): DatabaseAdapterFactory {
  const wait = async () => {
    for (let turns = Math.floor(Math.random() * (Math.random() < 0.02 ? 400 : 4)); turns > 0; turns -= 1) {
      await new Promise((resolve) => setImmediate(resolve))
    }
  }
  return around(database, { before: wait, after: wait })
}

type Extra = {
  /** Mixes up the reads and writes of different people. */
  isShuffled?: boolean
  people?: readonly TestUser[]
  /** The messages `audit` records. */
  audited?: readonly string[]
  /** Runs while a message is delivered, so before the ones that come after it. */
  onMessage?: (event: BetterAppsEvent) => Promise<void> | void
  /** Runs before each read and write, by the name of the database's method. For what others do at that very moment. */
  onQuery?: Around["before"]
}

/** A row as SQLite has it, whatever the database: dates and yes or no as numbers, and JSON as text. */
const plainRow = (row: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(row).map(([key, value]) => {
      if (value instanceof Date || typeof value === "boolean") {
        return [key, Number(value)]
      }
      return [key, typeof value === "object" && value !== null ? JSON.stringify(value) : value]
    })
  )

const ownMessages = [
  "event.due",
  "series.due",
  "request.expire",
  "offer.expire",
  "change.continue",
  "removal.continue",
  "waitlist.continue"
]

export function setup<
  TypeData extends MaybeSchema = undefined,
  Data extends MaybeSchema = undefined,
  Fields extends MaybeSchema = undefined
>(
  options: SchedulingOptions<TypeData, Data, Fields> = {},
  { isShuffled = false, people = [], audited, onMessage, onQuery }: Extra = {}
) {
  const delivered: BetterAppsEvent[] = []
  const heard: (OrgEvent & { isRestricted: boolean })[] = []
  const errors: unknown[] = []
  const record: EventHandler = async (event) => {
    delivered.push(event)
    await onMessage?.(event)
  }
  const types = audited ?? Object.keys(schedulingEvents()).filter((type) => !ownMessages.includes(type))
  const audit = defineFeature({
    id: "audit",
    on: { scheduling: Object.fromEntries(types.map((type) => [type, record])) },
    onAny: {
      wants: async (events) => events.map(({ type }) => types.includes(type)),
      handle: (event) => void heard.push(event)
    }
  })
  const database = openDatabase()
  let models: string[] = []
  let reader: DatabaseAdapter | undefined
  /** Keeps what the app reads and writes with, for the tests to read with. */
  const kept: DatabaseAdapterFactory = (given) => {
    models = Object.keys(given.schema)
    reader = database(given)
    return reader
  }
  const identity = testIdentity([...users, ...people])
  const feature = scheduling<TypeData, Data, Fields>({
    // The studio's admins manage everything. Anyone manages what they alone host.
    canManage: ({ actor, hosts }) =>
      actor.roles.includes("admin") || (!actor.anonymous && hosts.length === 1 && hosts[0] === actor.userId),
    ...options
  })
  const app = createBetterApps({
    features: [feature, audit, links],
    database: around(isShuffled ? shuffled(kept) : kept, { before: async (method) => onQuery?.(method) }),
    identity,
    onError: (error) => void errors.push(error)
  })
  const as = (userId: UserId | (string & {})) => ({ actor: identity.actor(userId) })
  /** What was sent, once it's delivered. */
  const sent = async (type?: string) => {
    await app.deliverEvents()
    return delivered.filter((event) => type === undefined || event.type === type)
  }
  /** Forgets what was sent until now. */
  const forget = async () => {
    await app.deliverEvents()
    delivered.length = 0
  }
  /** Moves the clock on to a time, then delivers what's due, as an app's scheduled job does. */
  const goTo = async (time: Date) => {
    vi.setSystemTime(time)
    return app.deliverEvents()
  }
  return {
    app,
    feature,
    api: app.api.scheduling,
    database,
    /** The names of all tables. */
    models,
    /** Reads and writes rows with it, for what no call does. */
    get db() {
      return reader!
    },
    /** Everything in some tables, as it was at one moment. */
    rowsOf: async (names: readonly string[]) => (await readAtOnce(reader!, names)).map((rows) => rows.map(plainRow)),
    /** Everything in a table. */
    rows: async (model: string) => (await reader!.findMany({ model })).map(plainRow),
    identity,
    errors,
    delivered,
    heard,
    as,
    sent,
    forget,
    goTo
  }
}

export type TestApp = ReturnType<typeof setup<undefined, undefined, undefined>>

/** An app where someone else does something right before a write. It's done once. */
export function setupMeanwhile(options: SchedulingOptions = {}) {
  let next: { method: string; run: () => Promise<unknown> } | null = null
  const onQuery = async (method: string) => {
    if (next?.method === method) {
      const { run } = next
      next = null
      await run()
    }
  }
  return {
    test: setup(options, { onQuery }) as TestApp,
    before: (method: "batch" | "deleteMany", run: () => Promise<unknown>) => {
      next = { method, run }
    }
  }
}

type Hosted = { hostId?: UserId | (string & {}); hours?: WeeklyHours; timeZone?: string }

type EventTypeInput = Parameters<TestApp["api"]["createEventType"]>[0]

/** An app whose event types have no metadata, whatever else it keeps. */
type WithEventTypes = Pick<TestApp, "as"> & {
  api: Pick<TestApp["api"], "listSchedules" | "createSchedule" | "createEventType">
}

/** Gives someone hours and an event type that anyone can book. */
export async function openForBooking(
  { api, as }: WithEventTypes,
  settings: Partial<EventTypeInput> = {},
  { hostId = "maya", hours = weekdays, timeZone = "Europe/London" }: Hosted = {}
) {
  const { schedules } = await api.listSchedules({ userId: hostId }, as(hostId))
  if (schedules.length === 0) {
    await api.createSchedule({ name: "Working hours", timeZone, hours, isDefault: true }, as(hostId))
  }
  const { eventType } = await api.createEventType({ title: "Intro call", isPublic: true, ...settings }, as(hostId))
  return eventType
}

/** Gives people the same hours, unless they have some. */
export async function giveHours(
  { api }: Pick<WithEventTypes, "api">,
  userIds: readonly string[],
  hours: WeeklyHours = weekdays,
  timeZone = "Europe/London"
) {
  await Promise.all(
    userIds.map(async (userId) =>
      api.createSchedule({ userId, name: "Working hours", timeZone, hours, isDefault: true })
    )
  )
}

/** A team of five at the studio. */
export const colleagues = ["ann", "ben", "cat", "dan", "eli"].map((id) => ({
  id,
  name: `${id[0]!.toUpperCase()}${id.slice(1)} Host`,
  email: `${id}@acme.test`,
  emailVerified: true,
  orgId: "acme",
  roles: ["teacher"]
}))

/** Lets the studio's admin open every booking. */
export const adminSeesAll = {
  canViewBooking: ({ actor }) => actor.roles.includes("admin")
} satisfies SchedulingOptions

/** The app with a team, who all have the same hours, and an admin who can open every booking. */
export async function setupTeam(
  hours?: WeeklyHours,
  options: SchedulingOptions = {},
  { isShuffled = false, people = [] }: Pick<Extra, "isShuffled" | "people"> = {}
): Promise<TestApp> {
  const test = setup({ ...adminSeesAll, ...options }, { people: [...colleagues, ...people], isShuffled }) as TestApp
  await giveHours(
    test,
    colleagues.map(({ id }) => id),
    hours
  )
  return test
}

/** Hosts with nothing said about them but who they are. */
export const hostedBy = (...userIds: string[]) => userIds.map((userId) => ({ userId }))

type NewEventType = Parameters<TestApp["api"]["createEventType"]>[0]

/** Makes an event type of an hour that anyone can book, as the studio's admin. Returns its id. */
export async function openTeam(
  test: Pick<TestApp, "api" | "as">,
  hosts: NewEventType["hosts"],
  settings: Partial<NewEventType> = {}
): Promise<string> {
  const { eventType } = await test.api.createEventType(
    { title: "Demo", isPublic: true, durationMinutes: 60, hosts, ...settings },
    test.as("ada")
  )
  return eventType.id
}

/** The values that Cloudflare D1 takes in one statement, and how long its text can be. */
const mostValues = 100
const mostText = 100_000

/** The queries of one request, until its answer is there and after that. */
type Counted = { queries: number; most: number; atLastLap: number }

/**
 * Refuses the queries a request makes past the 50 that Cloudflare D1 allows on its free plan, and one with more values
 * than D1 takes. On Postgres and MySQL nothing is counted. Only what runs through the function it returns is limited, each time as a request of its own, also when
 * several of them run at once. What a request leaves running after its answer isn't limited, and `lap` says how many
 * queries the request that it's called in has made since the last time.
 */
export function limitQueries(database: TestDatabase, most = 50) {
  const requests = new AsyncLocalStorage<Counted>()
  onStatement(database, (sql) => {
    const own = countsQueries ? requests.getStore() : undefined
    if (own) {
      own.queries += 1
    }
    if (own && own.most < Infinity) {
      const values = sql.split("?").length - 1
      if (own.queries > own.most) {
        throw new Error("Too many queries for one request.")
      }
      if (values > mostValues) {
        throw new Error(`${values} values in one statement: ${sql.slice(0, 200)}`)
      }
      if (sql.length > mostText) {
        throw new Error(`${sql.length} characters in one statement: ${sql.slice(0, 200)}`)
      }
    }
  })
  const count = async <Result>(
    request: () => Promise<Result>,
    limit = most
  ): Promise<{ result: Result; queries: number }> => {
    const own: Counted = { queries: 0, most: limit, atLastLap: 0 }
    return requests.run(own, async () => {
      try {
        const result = await request()
        return { result, queries: own.queries }
      } finally {
        own.most = Infinity
      }
    })
  }
  const lap = (): number => {
    const own = requests.getStore()
    if (!own) {
      return 0
    }
    const queries = own.queries - own.atLastLap
    own.atLastLap = own.queries
    return queries
  }
  return Object.assign(count, { lap })
}

/** Expects a call to fail with a code, and returns it. */
export async function refusal(call: Promise<unknown>): Promise<string> {
  const error: unknown = await call.then(
    () => {
      throw new Error("The call succeeded.")
    },
    (caught: unknown) => caught
  )
  return error instanceof Error && "code" in error
    ? String(error.code)
    : Promise.reject(error instanceof Error ? error : new Error(String(error)))
}

/** Runs something, and returns how SQLite looked up the rows for each of its queries. */
export async function plansOf(database: TestDatabase, run: () => Promise<unknown>): Promise<string[]> {
  const asked: string[] = []
  const stop = onStatement(database, (sql) => void asked.push(sql))
  await run()
  stop()
  return asked.map((sql) =>
    database.sqlite
      .prepare(`EXPLAIN QUERY PLAN ${sql}`)
      .all()
      .map(({ detail }) => String(detail))
      .join(", ")
  )
}
