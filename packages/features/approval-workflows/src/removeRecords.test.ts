import { createTestApp } from "@better-apps/testing"
import { defineEvent, eventModel, setupFeature, type DatabaseLimits, type SubjectDefinition } from "better-apps"
import { describe, expect, it, vi } from "vite-plus/test"
import { day, hour, inRequests, refusal, setup, stepOf, stopTheClock, users } from "../test/app.js"
import { workflows, type Flow } from "./index.js"
import { assignmentModel, flowModel, logModel, responseModel, runModel, stepModel } from "./schema.js"

stopTheClock()

const site = { subjectType: "design", subjectId: "acme-site" } as const
const record = { ...site, flow: "review" } as const
const review = {
  name: "Review",
  steps: [
    { key: "legal", requires: [{ group: "legal" }], deadline: { dueAfter: day } },
    { key: "finance", requires: [{ group: "finance" }] }
  ]
} as const satisfies Flow
const tables = [runModel, stepModel, assignmentModel, responseModel, logModel]

const app = () => setup({ review })

async function rowsIn({ app: { db } }: Pick<ReturnType<typeof app>, "app">) {
  return Promise.all(tables.map(async (model) => db.count({ model })))
}

/** Calls a removal until it's done, and returns how many calls that took. */
async function callsFor(remove: () => Promise<{ done: boolean }>): Promise<number> {
  let calls = 1
  while (!(await remove()).done) {
    calls += 1
  }
  return calls
}

describe("removeSubject", () => {
  it("removes a record's runs with everything under them, and nobody else's", async () => {
    const made = app()
    const { api, as, events, after } = made
    const kept = await api.start({ ...record, subjectId: "acme-shop" }, as("dana"))
    const before = await rowsIn(made)
    const { run } = await api.start(record, as("dana"))
    await api.respond({ decision: "approve", stepId: stepOf({ run }) }, as("lea"))
    await api.start({ ...record, spot: "hero" }, as("dana"))
    expect(await api.removeSubject(site)).toEqual({ done: true })
    expect(await rowsIn(made)).toEqual(before)
    expect((await api.getLatest(record, as("dana"))).run).toBeNull()
    expect((await api.get({ runId: kept.run.id }, as("dana"))).run?.state).toBe("running")
    expect(events("run.removed").map(({ data }) => data)).toMatchObject([{ run: site }, { run: site }])
    expect(events("subject.removed")).toMatchObject([{ data: site }])
    // Its deadlines find nothing to do.
    await after(2 * day)
    expect(events("step.overdue")).toMatchObject([{ data: { run: { subjectId: "acme-shop" } } }])
  })

  it("does some at a time, and says once when they're all gone", async () => {
    const made = app()
    const { api, as, events } = made
    const spots = Array.from({ length: 60 }, (_, index) => ({ ...record, spot: `spot-${index}` }))
    await api.startMany({ runs: spots.slice(0, 30) }, as("dana"))
    await api.startMany({ runs: spots.slice(30) }, as("dana"))
    expect(await callsFor(async () => api.removeSubject(site))).toBe(2)
    expect(await rowsIn(made)).toEqual([0, 0, 0, 0, 0])
    expect([events("run.removed").length, events("subject.removed").length]).toEqual([60, 1])
  })

  it.each([
    ["removeSubject", site],
    ["moveSubject", { ...site, toOrgId: "globex" }],
    ["removeOrganization", { orgId: "acme" }],
    ["removeUser", { userId: "lea" }],
    ["removePerson", { id: "sam@client.test" }]
  ])("can't be reached from a browser, like %s", async (action, input) => {
    const { send, identity } = app()
    expect((await send(`POST /${action}`, input, identity.headers("ada"))).status).toBe(404)
  })

  it("refuses a kind of record the app doesn't have", async () => {
    const { api } = app()
    const call = api.removeSubject({ subjectType: "poem" as "design", subjectId: "1" })
    expect(await refusal(call)).toMatchObject({ code: "INVALID_INPUT" })
  })
})

describe("removeOrganization", () => {
  it("removes its flows and runs, and leaves everyone else's", async () => {
    const made = setup(
      { review },
      { subjects: { design: { flows: ["review"], orgFlows: true, canStart: () => true } } }
    )
    const { api, as, events } = made
    const definition = { name: "Own", steps: [{ key: "legal", requires: [{ group: "legal" }] }] }
    for (const admin of ["ada", "gus"] as const) {
      await api.createFlow({ key: "own", subjectTypes: ["design"], definition }, as(admin))
    }
    await api.start(record, as("dana"))
    await api.start({ ...record, subjectId: "globex-site" }, as("gus"))
    expect(await callsFor(async () => api.removeOrganization({ orgId: "acme" }))).toBe(1)
    const where = [{ field: "orgId", value: "acme" }]
    const left = await Promise.all(
      [flowModel, runModel, assignmentModel, logModel].map(async (model) => [
        await made.app.db.count({ model, where }),
        await made.app.db.count({ model })
      ])
    )
    expect(left).toEqual([
      [0, 1],
      [0, 1],
      [0, 2],
      [0, 2]
    ])
    expect(events("organization.removed")).toMatchObject([{ data: { orgId: "acme" } }])
  })
})

describe("moveSubject", () => {
  const toGlobex = { ...site, toOrgId: "globex" }

  it("moves its runs to the new organization, and cancels the open one", async () => {
    const { api, as, events, after, moved, app: created } = app()
    const { run: old } = await api.start({ ...record, version: "v1" }, as("dana"))
    await api.respond({ decision: "approve", stepId: stepOf({ run: old }) }, as("lea"))
    await api.respond({ decision: "approve", stepId: stepOf(await api.get({ runId: old.id }, as("mia"))) }, as("mia"))
    await after(60)
    const { run: open } = await api.start({ ...record, version: "v2" }, as("dana"))
    moved.set(site.subjectId, "globex")
    expect(await callsFor(async () => api.moveSubject(toGlobex))).toBe(1)
    // The old organization hears how its approval ended, and the new one what it has now.
    expect(events("run.cancelled")).toMatchObject([{ data: { run: { id: open.id, orgId: "acme" }, note: null } }])
    expect(events("step.ended").at(-1)).toMatchObject({
      data: { run: { id: open.id, orgId: "acme", state: "cancelled" }, step: { state: "cancelled" } }
    })
    expect(events("run.moved").map(({ data }) => data)).toMatchObject([
      { run: { id: open.id, orgId: "globex", state: "cancelled" }, fromOrgId: "acme" },
      { run: { id: old.id, orgId: "globex", state: "approved" }, fromOrgId: "acme" }
    ])
    for (const model of [runModel, assignmentModel, responseModel, logModel]) {
      expect(await created.db.count({ model, where: [{ field: "orgId", value: "acme" }] })).toBe(0)
    }
    expect((await api.organizationHistory({ orgId: "globex" })).entries.map(({ type }) => type)).toContain("run.moved")
    // The approval stands, for the people who have the record now.
    expect((await api.status({ ...record, version: "v1" }, as("gus"))).approved).toBe(true)
    expect((await api.getLatest(record, as("gus"))).run).toMatchObject({ id: open.id, state: "cancelled" })
    expect(await refusal(api.get({ runId: old.id }, as("ada")))).toMatchObject({ code: "NOT_FOUND" })
    expect((await api.inbox(undefined, as("lea"))).items).toEqual([])
    await after(2 * day)
    expect(events("step.overdue")).toEqual([])
  })

  it("keeps the newest run the latest, and does nothing the second time", async () => {
    const { api, as, after, app: created } = app()
    for (const version of ["v1", "v2", "v3"]) {
      const { run } = await api.start({ ...record, version }, as("dana"))
      await api.cancel({ runId: run.id }, as("dana"))
      await after(60)
    }
    await api.moveSubject(toGlobex)
    const rows = async () =>
      (await created.db.findMany<{ version: string; number: number; latestKey: string | null }>({ model: runModel }))
        .sort((a, b) => b.number - a.number)
        .map(({ version, latestKey }) => [version, latestKey !== null])
    expect(await rows()).toEqual([
      ["v3", true],
      ["v2", false],
      ["v1", false]
    ])
    expect(await api.moveSubject(toGlobex)).toEqual({ done: true })
    expect(await rows()).toHaveLength(3)
    const entries = (await api.organizationHistory({ orgId: "globex", limit: 50 })).entries
    expect(entries.filter(({ type }) => type === "run.moved")).toHaveLength(3)
  })

  it("keeps runs that started at the same moment in order", async () => {
    const { api, as, app: created } = app()
    const versions = ["v1", "v2", "v3", "v4", "v5", "v6", "v7", "v8"]
    for (const version of versions) {
      const { run } = await api.start({ ...record, version }, as("dana"))
      await api.cancel({ runId: run.id }, as("dana"))
    }
    await callsFor(async () => api.moveSubject(toGlobex))
    const rows = await created.db.findMany<{ version: string; latestKey: string | null }>({
      model: runModel,
      sortBy: { field: "number", direction: "asc" }
    })
    expect(rows.map(({ version }) => version)).toEqual(versions)
    expect(rows.map(({ latestKey }) => latestKey !== null)).toEqual(versions.map((version) => version === "v8"))
  })

  it("does a part in each call, which one request can do", async () => {
    const made = setup({ review }, {}, [])
    const { api, as, app: created } = made
    const spots = Array.from({ length: 12 }, (_, index) => ({ ...record, spot: `spot-${index}` }))
    await api.startMany({ runs: spots }, as("dana"))
    const inRequest = inRequests(made.database)
    expect(await callsFor(async () => inRequest(async () => api.moveSubject(toGlobex)))).toBeGreaterThan(1)
    expect(await created.db.count({ model: runModel, where: [{ field: "orgId", value: "globex" }] })).toBe(12)
  })

  it("goes behind a run the new organization already has for it", async () => {
    const { api, as, app: created } = app()
    const { run: old } = await api.start(record, as("dana"))
    await created.db.updateMany({
      model: runModel,
      where: [{ field: "id", value: old.id }],
      update: { orgId: "elsewhere", latestKey: "elsewhere", activeKey: "elsewhere" }
    })
    const { run: current } = await api.start(record, as("dana"))
    await api.moveSubject({ ...site, toOrgId: "acme" })
    expect((await api.getLatest(record, as("dana"))).run?.id).toBe(current.id)
    expect((await api.get({ runId: old.id }, as("dana"))).run?.state).toBe("cancelled")
  })

  it("never lets an approval it brings outrank what the new organization has decided since", async () => {
    const { api, as, app: created } = app()
    for (let count = 0; count < 2; count += 1) {
      const { run } = await api.start({ ...record, version: "v1" }, as("dana"))
      const next = await api.respond({ decision: "approve", stepId: stepOf({ run }) }, as("lea"))
      await api.respond({ decision: "approve", stepId: stepOf(next) }, as("mia"))
    }
    await created.db.updateMany({ model: runModel, where: [], update: { orgId: "elsewhere", latestKey: null } })
    const { run } = await api.start({ ...record, version: "v1" }, as("dana"))
    await api.respond({ decision: "reject", stepId: stepOf({ run }) }, as("lea"))
    await api.moveSubject({ ...site, toOrgId: "acme" })
    expect(await api.status({ ...record, version: "v1" })).toMatchObject({ approved: false, latest: { id: run.id } })
  })
})

describe("with comments", () => {
  // Comments' subject types and events, as @better-apps/comments declares them, without its tables.
  function withComments(limits?: DatabaseLimits) {
    const orgs = new Map([["t-1", "acme"]])
    const inOrg: SubjectDefinition = {
      canView: ({ actor }) => actor.orgId === orgs.get("t-1"),
      getOrgId: () => orgs.get("t-1") || null
    }
    const fakeEvents = {
      "comment.deleted": defineEvent(),
      "thread.deleted": defineEvent(),
      "thread.moved": defineEvent()
    }
    const own = setupFeature({ events: fakeEvents })
    const comments = own.defineFeature({
      id: "comments",
      subjects: { "comments.thread": inOrg, "comments.comment": inOrg },
      actions: {
        emit: own.defineAction({
          serverOnly: true,
          handler: async ({ input, emit }) => {
            const { type, data } = input as { type: keyof typeof fakeEvents; data: unknown }
            emit(type, data)
          }
        })
      }
    })
    const rules = { flows: ["review"], canStart: () => true } as const
    const feature = workflows({
      flows: { review },
      groups: { legal: () => [{ userId: "lea" }], finance: () => [{ userId: "mia" }] },
      subjects: { "comments.thread": rules, "comments.comment": rules }
    })
    const errors: unknown[] = []
    const {
      app: created,
      database,
      identity
    } = createTestApp({
      features: [comments, feature],
      users,
      limits,
      onError: (error) => void errors.push(error)
    })
    const api = created.api.workflows
    const start = async (subjectType: "comments.thread" | "comments.comment", subjectId: string) =>
      api.start({ subjectType, subjectId, flow: "review" }, { actor: identity.actor("dana") })
    const states = async () =>
      (await created.db.findMany<{ subjectId: string; orgId: string; state: string }>({ model: runModel }))
        .map(({ subjectId, orgId, state }) => `${subjectId} ${orgId} ${state}`)
        .sort()
    return { feature, start, states, orgs, database, errors, app: created, emit: created.api.comments.emit }
  }
  const thread = { id: "t-1", orgId: "acme" }

  it("removes the runs of a comment or thread that's deleted", async () => {
    const { start, states, emit } = withComments()
    await start("comments.thread", "t-1")
    await start("comments.comment", "c-1")
    await start("comments.comment", "c-2")
    await emit({ type: "comment.deleted", data: { comment: { id: "c-1" }, thread } })
    expect(await states()).toEqual(["c-2 acme running", "t-1 acme running"])
    await emit({ type: "thread.deleted", data: { thread, commentIds: ["c-2"] } })
    expect(await states()).toEqual([])
  })

  it("moves them with a thread that's moved", async () => {
    const { start, states, emit, orgs } = withComments()
    await start("comments.thread", "t-1")
    await start("comments.comment", "c-1")
    orgs.set("t-1", "globex")
    await emit({
      type: "thread.moved",
      data: { thread: { id: "t-1", orgId: "globex" }, fromOrgId: "acme", commentIds: ["c-1"] }
    })
    expect(await states()).toEqual(["c-1 globex cancelled", "t-1 globex cancelled"])
  })

  /** Far fewer than any database allows, so what a few comments have is already too much for one delivery. */
  const mostQueries = 60

  it.each([
    ["removes", "thread.deleted", []],
    ["moves", "thread.moved", Array.from({ length: 12 }, (_, index) => `c-${index} globex cancelled`).sort()]
  ])("%s a long thread's some at a time", async (_, type, expected) => {
    const {
      start,
      states,
      orgs,
      emit,
      database,
      errors,
      app: created
    } = withComments({ queriesPerRequest: mostQueries })
    // Most comments never had a run.
    const commentIds = Array.from({ length: 150 }, (_none, index) => `c-${index}`)
    for (const id of commentIds.slice(0, 12)) {
      await start("comments.comment", id)
    }
    orgs.set("t-1", "globex")
    const inRequest = inRequests(database, mostQueries)
    await inRequest(async () => emit({ type, data: { thread: { id: "t-1", orgId: "globex" }, commentIds } }))
    for (let runs = 0; runs < 20; runs += 1) {
      vi.setSystemTime(Date.now() + hour * 1000)
      await inRequest(async () => created.deliverEvents())
    }
    expect(errors).toEqual([])
    expect(await states()).toEqual(expected)
    // One that keeps failing would still be there.
    const unfinished = [{ field: "type", operator: "in" as const, value: [type, "comments.follow"] }]
    expect(await created.db.count({ model: eventModel, where: unfinished })).toBe(0)
  })

  it.each([
    ["another organization", "hoa"],
    ["no organization", ""]
  ])("aren't moved back by an event that comes after they went to %s", async (_, orgId) => {
    const { start, states, emit, orgs } = withComments()
    await start("comments.thread", "t-1")
    orgs.set("t-1", orgId)
    await emit({ type: "thread.moved", data: { thread: { id: "t-1", orgId: "globex" }, commentIds: [] } })
    expect(await states()).toEqual([`t-1 ${orgId} cancelled`])
  })

  it("follows them only when they can have runs", () => {
    expect(Object.keys(withComments().feature.on)).toEqual(["workflows", "comments"])
    const other = workflows({
      flows: { review },
      groups: { legal: () => [], finance: () => [] },
      subjects: { design: {} }
    })
    expect(Object.keys(other.on)).toEqual(["workflows"])
  })
})
