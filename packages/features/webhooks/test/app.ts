// A test app that bills two organizations, Acme and Globex, and sends webhooks. A `feed` feature records every one of
// webhooks' own events that it's delivered.
import { testDatabase } from "@better-apps/testing/database"
import { testIdentity, type TestUser } from "@better-apps/testing/identity"
import {
  createBetterApps,
  defineEvent,
  defineFeature,
  type BetterAppsEvent,
  type BetterAppsFeature,
  type DatabaseAdapter,
  type DatabaseAdapterFactory,
  type EventHandler,
  type SubjectDefinition,
  type Telemetry
} from "better-apps"
import { afterEach, beforeEach, vi } from "vite-plus/test"
import type { MaybeSchema } from "../src/data"
import type { SourceDefinitions } from "../src/defineSource"
import { webhooks, webhooksEvents, type QueueAdapters, type WebhooksOptions } from "../src/index"
import type {
  AttemptRow,
  ConnectionRow,
  DeliveryRow,
  DestinationRow,
  EventRow,
  ReceivedRow,
  SecretRow
} from "../src/schema"
import { createReceivers } from "./receivers"

export const users = [
  { id: "alex", name: "Alex Acme", orgId: "acme", roles: ["owner"] },
  { id: "bob", name: "Bob Babbage", orgId: "acme", roles: [] },
  { id: "gus", name: "Gus Globex", orgId: "globex", roles: ["admin"] },
  // Someone who works alone, without an organization.
  { id: "sol", name: "Sol Solo", orgId: null, roles: ["admin"] },
  // Someone of the team that runs the app.
  { id: "sam", name: "Sam Staff", orgId: null, roles: ["staff"] }
] as const satisfies readonly TestUser[]

export type UserId = (typeof users)[number]["id"]

export const encryptionKey = "the key of the tests, which is long enough"

export type Invoice = { id: string; orgId: string | null; paidAt: Date; isPrivate?: boolean; customerId?: string }

const example: Invoice = { id: "invoice_1", orgId: "acme", paidAt: new Date("2027-01-04T07:00:00.000Z") }

/** An invoice, and the customer that it's for. */
const getSubjects = ({ invoice: { id, customerId } }: { invoice: { id: string; customerId?: string } }) => [
  { subjectType: "invoice", subjectId: id },
  ...(customerId ? [{ subjectType: "customer", subjectId: customerId }] : [])
]

export const appEvents = {
  "invoice.paid": defineEvent<{ invoice: Invoice; cardFingerprint?: string }>({
    getOrgId: ({ invoice }) => invoice.orgId,
    getSubjects,
    isRestricted: ({ invoice }) => invoice.isPrivate === true,
    omit: ["cardFingerprint"],
    example: { invoice: example }
  }),
  "invoice.sent": defineEvent<{ invoice: Invoice }>({ getOrgId: ({ invoice }) => invoice.orgId, getSubjects }),
  // It doesn't say which organization it's about, so it stays inside.
  "report.made": defineEvent<{ rows: number }>()
}

export const start = new Date("2027-01-04T08:00:00.000Z")

/** Stops the clock for each test in a file, so only `travel` moves it, and takes the chance out of retries. */
export function stopTheClock(): void {
  beforeEach(() => {
    // Mock Date alone so vi.waitFor cannot advance the clock while polling.
    vi.setSystemTime(start)
    vi.spyOn(Math, "random").mockReturnValue(0)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })
}

export const minutes = (count: number): number => count * 60_000
export const hours = (count: number): number => minutes(count * 60)
export const days = (count: number): number => hours(count * 24)

/** Moves the clock on. */
export const travel = (ms: number): void => void vi.setSystemTime(Date.now() + ms)

type Extra = {
  /** Other features of the app. */
  features?: readonly BetterAppsFeature[]
  subjects?: Record<string, SubjectDefinition>
  /** An app whose database this one shares, as a second server or a newer version does. */
  beside?: { db: DatabaseAdapter }
  /** Runs before each read and write, by the name of the database's method and the table. */
  onQuery?: (method: string, args: readonly unknown[]) => Promise<void> | void
  telemetry?: Telemetry
}

/** A database that runs something before each read and write. */
function watched(database: DatabaseAdapterFactory, onQuery: NonNullable<Extra["onQuery"]>): DatabaseAdapterFactory {
  return (options) =>
    new Proxy(database(options), {
      get(target, name, receiver) {
        const value: unknown = Reflect.get(target, name, receiver)
        return typeof value === "function"
          ? async (...args: unknown[]) => {
              await onQuery(String(name), args)
              return (value as (...given: unknown[]) => unknown).apply(target, args)
            }
          : value
      }
    })
}

export function setup<
  Schema extends MaybeSchema = undefined,
  Sent = never,
  Sources extends SourceDefinitions = Record<never, never>,
  Queues extends QueueAdapters = readonly []
>(
  options: Partial<WebhooksOptions<Schema, Sent, Sources, Queues>> = {},
  { features = [], subjects = {}, beside, onQuery = () => undefined, telemetry }: Extra = {}
) {
  const receivers = createReceivers()
  const delivered: BetterAppsEvent[] = []
  const errors: unknown[] = []
  const record: EventHandler = (event) => void delivered.push(event)
  const feed = defineFeature({
    id: "feed",
    on: { webhooks: Object.fromEntries(Object.keys(webhooksEvents()).map((type) => [type, record])) }
  })
  const database = testDatabase()
  let reader: DatabaseAdapter | undefined
  const kept: DatabaseAdapterFactory = (given) => {
    reader = beside?.db ?? database(given)
    return reader
  }
  const identity = testIdentity(users)
  const feature = webhooks<Schema, Sent, Sources, Queues>({
    encryptionKey,
    send: receivers.send,
    canManageSources: ({ actor }) => actor.roles.includes("staff"),
    ...options
  })
  const app = createBetterApps({
    features: [feature, feed, ...features],
    events: appEvents,
    subjects,
    database: watched(kept, async (method, args) => onQuery(method, args)),
    identity,
    telemetry,
    onError: (error) => void errors.push(error)
  })

  const working = new Set<Promise<unknown>>()
  /** Keeps work going after a call, as a server does. */
  const waitUntil = (work: Promise<unknown>) => {
    working.add(work)
    void work.finally(() => working.delete(work)).catch(() => undefined)
  }
  /** Waits until everything that goes on after calls is done. */
  const settle = async () => {
    while (working.size > 0) {
      await Promise.allSettled(working)
    }
  }
  let count = 0
  /** Has the app pay an invoice, and waits for what that sends. */
  const pay = async (invoice: Partial<Invoice> = {}) => {
    count += 1
    const paid = { id: `invoice_${count}`, orgId: "acme", paidAt: new Date(), ...invoice }
    await app.emit("invoice.paid", { invoice: paid, cardFingerprint: "4242" }, { waitUntil })
    await settle()
    return paid
  }
  /** Runs the scheduled job, and waits for what that sends. */
  const run = async () => {
    const report = await app.deliverEvents({ waitUntil })
    await settle()
    return report
  }
  /** Runs the scheduled job every so often for a while. */
  const runFor = async (ms: number, everyMs = minutes(1)) => {
    for (let passed = 0; passed < ms; passed += everyMs) {
      travel(everyMs)
      await run()
    }
  }
  const db = () => reader!
  /** Has a sender send something to an address of the app. What the app does with it goes on after the answer. */
  const postTo = async (
    path: string,
    { body, headers }: { body: RequestInit["body"]; headers: Record<string, string> }
  ) =>
    app.handler(new Request(`https://app.test${path}`, { method: "POST", headers, body: body ?? null }), { waitUntil })
  return {
    app,
    feature,
    api: app.api.webhooks,
    identity,
    receivers,
    errors,
    database,
    waitUntil,
    settle,
    pay,
    run,
    runFor,
    get db() {
      return db()
    },
    as: (userId: UserId) => ({ actor: identity.actor(userId) }),
    /** Webhooks' own events, once they're delivered. */
    events: (type?: string) => delivered.filter((event) => type === undefined || event.type === type),
    /** Calls the app over HTTP, and waits for what goes on after the answer. */
    fetch: async (method: string, path: string, { body, userId }: { body?: unknown; userId?: UserId } = {}) => {
      const request = new Request(`https://app.test/api/apps/webhooks${path}`, {
        method,
        headers: { "content-type": "application/json", ...(userId ? identity.headers(userId) : {}) },
        body: body === undefined ? null : JSON.stringify(body)
      })
      const response = await app.handler(request, { waitUntil })
      await settle()
      return response
    },
    postTo,
    /** The same for one of the app's own sources. */
    post: async (source: string, sent: Parameters<typeof postTo>[1]) =>
      postTo(`/api/apps/webhooks/sources/${source}/received-events`, sent),
    connectionRows: async () =>
      db().findMany<ConnectionRow>({ model: "webhooks.connection", sortBy: { field: "createdAt", direction: "asc" } }),
    receivedRows: async () =>
      db().findMany<ReceivedRow>({ model: "webhooks.receivedEvent", sortBy: { field: "createdAt", direction: "asc" } }),
    destinationRows: async () => db().findMany<DestinationRow>({ model: "webhooks.destination" }),
    secretRows: async () => db().findMany<SecretRow>({ model: "webhooks.secret" }),
    eventRows: async () => db().findMany<EventRow>({ model: "webhooks.event" }),
    deliveryRows: async () =>
      db().findMany<DeliveryRow>({ model: "webhooks.delivery", sortBy: { field: "createdAt", direction: "asc" } }),
    attemptRows: async () =>
      db().findMany<AttemptRow>({ model: "webhooks.attempt", sortBy: { field: "startTime", direction: "asc" } })
  }
}

export type TestApp = ReturnType<typeof setup<undefined, never, Record<never, never>, readonly []>>

export const receiver = "https://hooks.example.com/acme"

/** Adds a destination as an organization's owner. */
export const add = async (
  t: { api: Pick<TestApp["api"], "create">; as: TestApp["as"] },
  { url = receiver, events = ["*"], userId = "alex" }: { url?: string; events?: string[]; userId?: UserId } = {}
) => t.api.create({ url, events }, t.as(userId))
