// A test app with approvals on an agency's designs, a homeowners' association's applications, bookings a host accepts,
// and public pages. An `audit` feature records every event it's delivered, and what it hears of those that say which
// organization they're about. A `links` feature lets a request open the links its `x-links` header lists, the way a short
// link does.
import { createTestApp } from "@better-apps/testing"
import { limitQueries, type TestDatabase } from "@better-apps/testing/database"
import type { TestUser } from "@better-apps/testing/identity"
import {
  eventModel,
  type DatabaseAdapter,
  type DatabaseLimits,
  type Where,
  defineFeature,
  type Author,
  type BetterAppsEvent,
  type EventHandler,
  type OrgEvent,
  type SubjectDefinition
} from "better-apps"
import { afterEach, beforeEach, vi } from "vite-plus/test"
import { z } from "zod"
import {
  workflows,
  workflowsEvents,
  type Flow,
  type Person,
  type SubjectRules,
  type WorkflowsOptions
} from "../src/index.js"
import { designApproval, hostApproval, invoicePayment, structureApplication } from "./flows.js"

const committee = ["cal", "cam", "cat", "chi", "cody", "cora", "cy"] as const

export const users = [
  { id: "ada", name: "Ada Admin", email: "ada@acme.test", emailVerified: true, orgId: "acme", roles: ["admin"] },
  { id: "dana", name: "Dana Designer", email: "dana@acme.test", emailVerified: true, orgId: "acme", roles: [] },
  { id: "lea", name: "Lea Legal", email: "lea@acme.test", emailVerified: true, orgId: "acme", roles: [] },
  { id: "lou", name: "Lou Legal", email: "lou@acme.test", emailVerified: true, orgId: "acme", roles: [] },
  { id: "mia", name: "Mia", email: "mia@acme.test", emailVerified: true, orgId: "acme", roles: ["account-manager"] },
  { id: "meg", name: "Meg Manager", email: "meg@acme.test", orgId: "acme", roles: ["manager"] },
  { id: "max", name: "Max", email: "max@acme.test", emailVerified: true, orgId: "acme", roles: ["account-manager"] },
  // Someone from outside the agency, whose address is checked, and someone whose address isn't.
  { id: "cleo", name: "Cleo Client", email: "Cleo@client.test", emailVerified: true, orgId: null, roles: [] },
  { id: "eve", name: "Eve", email: "sam@client.test", emailVerified: false, orgId: null, roles: [] },
  { id: "gus", name: "Gus Globex", email: "gus@globex.test", orgId: "globex", roles: ["admin", "account-manager"] },
  { id: "amy", name: "Amy Applicant", email: "amy@hoa.test", emailVerified: true, orgId: "hoa", roles: [] },
  { id: "stan", name: "Stan Staff", email: "stan@hoa.test", emailVerified: true, orgId: "hoa", roles: ["admin"] },
  ...committee.map((id) => ({ id, name: id, email: `${id}@hoa.test`, orgId: "hoa", roles: [] as string[] })),
  { id: "bea", name: "Bea Board", email: "bea@hoa.test", orgId: "hoa", roles: ["board"] },
  { id: "ben", name: "Ben Board", email: "ben@hoa.test", orgId: "hoa", roles: ["board"] },
  { id: "bo", name: "Bo Board", email: "bo@hoa.test", orgId: "hoa", roles: ["board"] },
  { id: "hal", name: "Hal Host", email: "hal@stay.test", orgId: null, roles: [] }
] as const satisfies readonly TestUser[]

export type UserId = (typeof users)[number]["id"]

export const sam = { name: "Sam Client", email: "sam@client.test" } as const

/**
 * The app's records. Each belongs to the organization its id starts with, until it's in `moved`. Only some people there
 * may know of one whose id ends in `-secret`.
 */
function recordTypes(moved: ReadonlyMap<string, string>) {
  const orgOf = (subjectId: string) =>
    moved.get(subjectId) ?? (subjectId.startsWith("solo-") ? null : (subjectId.split("-")[0] ?? null))
  const inOrg: SubjectDefinition = {
    getOrgId: ({ subjectId }) => orgOf(subjectId),
    canView: ({ actor, subjectId }) => actor.orgId === orgOf(subjectId),
    isRestricted: ({ subjectId }) => subjectId.endsWith("-secret")
  }
  return {
    design: inOrg,
    application: inOrg,
    booking: { getOrgId: () => null, canView: ({ actor }) => actor.userId === "hal" },
    invoice: inOrg,
    page: { ...inOrg, publicRead: true, canView: () => true }
  } satisfies Record<string, SubjectDefinition>
}

const user = (userId: UserId): Person => ({ userId })

/** The answers of the app's own functions, which a test can change or break. */
export function answers() {
  return {
    groups: {
      legal: [user("lea"), user("lou")],
      "senior-designers": [user("ada")],
      staff: [user("stan")],
      committee: committee.map(user),
      host: [user("hal")],
      finance: [user("mia"), user("max")]
    } as Record<string, readonly Person[] | Error>,
    conditions: { makesClaims: true, manyIssues: false, structural: true, overLimit: true } as Record<
      string,
      boolean | Error
    >
  }
}

function answer<Value>(value: Value | Error | undefined): Value {
  if (value === undefined || value instanceof Error) {
    throw value ?? new Error("The test has no answer for this.")
  }
  return value
}

/** Someone and what their link lets them do, as the app stores it with the link. */
export type Link = {
  subjectType: string
  subjectId: string
  person: { name: string; id: string; email?: string } | null
  canApprove?: boolean
}

/** A link to a record made for Sam. */
export function linkFor(subjectId: string, { subjectType = "design", canApprove = true } = {}): Link {
  return { subjectType, subjectId, canApprove, person: { ...sam, id: sam.email } }
}

/** A request from someone who opened links, signed in when `headers` says so. */
export function visit(links: readonly Link[], headers: Record<string, string> = {}): Request {
  return new Request("https://app.test/", { headers: { ...headers, "x-links": JSON.stringify(links) } })
}

const linkShape = z.array(
  z.object({
    subjectType: z.string(),
    subjectId: z.string(),
    canApprove: z.boolean().optional(),
    person: z.object({ name: z.string(), id: z.string(), email: z.string().optional() }).nullable()
  })
)

const links = defineFeature({
  id: "links",
  grants: {
    getShares: (checks) =>
      checks.map(({ subjectType, subjectId, request }) =>
        linkShape
          .parse(JSON.parse(request.headers.get("x-links") ?? "[]"))
          .filter((link) => link.subjectType === subjectType && link.subjectId === subjectId)
          .map(({ canApprove = false, person }) => ({ metadata: { canApprove }, person }))
      )
  }
})

export const flows = {
  "design-approval": designApproval,
  "structure-application": structureApplication,
  "host-approval": hostApproval,
  "invoice-payment": invoicePayment
} as const satisfies Record<string, Flow>

export const hour = 60 * 60
export const day = 24 * hour

/** Stops the clock on a Monday morning for each test in a file, so only `after` moves it. */
export function stopTheClock(): void {
  beforeEach(() => void vi.useFakeTimers({ now: new Date("2026-03-02T09:00:00.000Z"), toFake: ["Date"] }))
  afterEach(() => void vi.useRealTimers())
}

/** The kinds of records the app has, which all have the same rules by default. */
export type DefaultRules = Record<keyof ReturnType<typeof recordTypes>, SubjectRules>

/** The options a test can change. Its own `subjects` replace the usual rules. */
export type ExtraOptions<Rules> = Partial<Omit<WorkflowsOptions, "flows" | "subjects">> & {
  subjects?: Rules
  limits?: DatabaseLimits
}

/** Creates the app with some flows, which every kind of record can use. `extra` changes the other options. */
export function setup<
  const Flows extends Record<string, Flow>,
  const Rules extends WorkflowsOptions["subjects"] = DefaultRules
>(
  appFlows: Flows,
  { subjects: ownRules, limits, ...extra }: ExtraOptions<Rules> = {},
  /** The events `audit` records. */
  audited: readonly string[] = Object.keys(workflowsEvents)
) {
  const given = answers()
  const moved = new Map<string, string>()
  const delivered: BetterAppsEvent[] = []
  const heard: (OrgEvent & { isRestricted: boolean })[] = []
  const errors: unknown[] = []
  const record: EventHandler = (event) => void delivered.push(event)
  const audit = defineFeature({
    id: "audit",
    on: { workflows: Object.fromEntries(audited.map((type) => [type, record])) },
    onAny: {
      wants: async (events) => events.map(({ type }) => audited.includes(type)),
      handle: (event) => void heard.push(event)
    }
  })
  const rules = {
    flows: Object.keys(appFlows),
    canStart: () => true,
    canApproveWhenShared: ({ share }: { share: { metadata: Readonly<Record<string, unknown>> | null } }) =>
      share.metadata?.canApprove === true
  }
  const feature = workflows({
    flows: appFlows,
    groups: Object.fromEntries(Object.keys(given.groups).map((name) => [name, () => answer(given.groups[name])])),
    conditions: Object.fromEntries(
      Object.keys(given.conditions).map((name) => [name, () => answer(given.conditions[name])])
    ),
    checks: { brand: { name: "Brand check" }, payment: { name: "Payment" } },
    // Each kind of record has the same rules, unless a test gives its own.
    subjects: (ownRules ?? { design: rules, application: rules, booking: rules, invoice: rules, page: rules }) as Rules,
    canManage: ({ actor }) => actor.roles.includes("admin"),
    ...extra
  })
  const { app, database, identity } = createTestApp({
    subjects: recordTypes(moved),
    features: [feature, audit, links],
    users,
    limits,
    onError: (error) => void errors.push(error)
  })
  const as = (userId: UserId) => ({ actor: identity.actor(userId) })
  const from = (...opened: Link[]) => ({ request: visit(opened) })
  const events = (type?: string) => delivered.filter((event) => type === undefined || event.type === type)
  /** Calls an address over HTTP, such as `POST /runs`. */
  const send = async (address: string, body?: unknown, headers: Record<string, string> = {}) => {
    const [method, path] = address.split(" ") as [string, string]
    return app.handler(
      new Request(`https://app.test/api/apps/workflows${path}`, {
        method,
        headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers },
        body: body === undefined ? null : JSON.stringify(body)
      })
    )
  }
  /** Moves the clock on, then delivers what's due, as an app's scheduled job does. */
  const after = async (seconds: number) => {
    vi.setSystemTime(Date.now() + seconds * 1000)
    return app.deliverEvents()
  }
  return {
    app,
    feature,
    api: app.api.workflows,
    database,
    identity,
    given,
    moved,
    events,
    errors,
    delivered,
    heard,
    as,
    from,
    send,
    after
  }
}

/** Creates an app that says which version of a design there is to approve. A test changes that through `now`. */
export function setupVersioned<const Flows extends Record<string, Flow>>(appFlows: Flows, version: string | null) {
  const now = { version }
  const design: SubjectRules = { flows: Object.keys(appFlows), canStart: () => true, getVersion: () => now.version }
  return { ...setup(appFlows, { subjects: { design } }), now }
}

/** Runs requests that each may only make so many queries, which is what Cloudflare D1 allows on its free plan. */
export function inRequests(database: TestDatabase, most?: number) {
  const limited = limitQueries(database, most)
  return async <Result>(request: () => Promise<Result>): Promise<Result> => (await limited(request)).result
}

/** Makes the outbox fail to remove events of some types, as if the server stopped after what an event changed. */
export function crashOn(
  { app, database }: { app: { db: DatabaseAdapter }; database: TestDatabase },
  types: readonly string[]
) {
  return database.onWrite(async (operation) => {
    if (operation.type === "deleteMany" && operation.model === eventModel) {
      const where: Where[] = [...operation.where, { field: "type", operator: "in", value: types }]
      if ((await app.db.count({ model: eventModel, where })) > 0) {
        throw new Error("The server stopped.")
      }
    }
  })
}

/** The author server code names for someone. */
export function named({ name, email }: { name: string; email: string }): Author {
  return { type: "external", name, id: email }
}

/** The id of the step a run is at. */
export function stepOf(view: { run: { step: { id: string } | null } | null }): string {
  const id = view.run?.step?.id
  if (id === undefined) {
    throw new Error("The run isn't at a step the caller can see.")
  }
  return id
}

/** Expects a call to fail with a code, and returns its message. */
export async function refusal(call: Promise<unknown>): Promise<{ code: unknown; message: string }> {
  const error: unknown = await call.then(
    () => {
      throw new Error("The call succeeded.")
    },
    (caught: unknown) => caught
  )
  return error instanceof Error && "code" in error
    ? { code: error.code, message: error.message }
    : Promise.reject(error instanceof Error ? error : new Error(String(error)))
}

/** The steps a run has been through, such as `staff approved > committee open`. */
export function pathOf(view: {
  run: { state: string; steps: readonly { key: string; state: string }[] } | null
}): string {
  const steps = view.run?.steps.map(({ key, state }) => `${key} ${state}`) ?? []
  return [...steps, view.run?.state].join(" > ")
}
