import { eventModel } from "better-apps"
import { describe, expect, it } from "vite-plus/test"
import { hour, named, pathOf, refusal, sam, setup, stepOf, stopTheClock, type UserId } from "../test/app.js"
import type { Flow } from "./index.js"
import { assignmentModel, flowModel, logModel, responseModel, runModel, stepModel, type RunRow } from "./schema.js"

stopTheClock()

const record = { subjectType: "design", subjectId: "acme-site", flow: "review" } as const
const lea = { userId: "lea" }
const lou = { userId: "lou" }
const review = {
  name: "Review",
  steps: [
    { key: "legal", requires: [{ people: [lea, lou], count: "all" }], on: { changes: "starter" } },
    { key: "client", requires: [{ chosen: "client", count: "all" }] },
    { key: "again", requires: [{ people: [lea, { userId: "mia" }], count: "all" }] }
  ]
} as const satisfies Flow
const approvers = { client: [sam, lea] }
/** An answer the app took from Sam, who has no account. */
const bySam = { author: named(sam) }

async function started(flow: Flow = review) {
  const app = setup({ review: flow })
  const { api, as, app: created } = app
  const view = await api.start({ ...record, approvers } as never, as("dana"))
  /** Every row of every table, as text. */
  const stored = async () =>
    JSON.stringify(
      await Promise.all(
        [flowModel, runModel, stepModel, assignmentModel, responseModel, logModel].map(async (model) =>
          created.db.findMany({ model })
        )
      )
    )
  const read = async (who: UserId = "ada") => (await api.get(record, as(who))).run
  return { ...app, id: view.run.id, stepId: stepOf(view), stored, read }
}

describe("removeUser", () => {
  it("takes them off the open step, which is counted again without them", async () => {
    const { api, as, stepId, events, read } = await started()
    await api.approve({ stepId }, as("lou"))
    expect(await api.removeUser(lea)).toEqual({ done: true })
    expect(pathOf({ run: await read() })).toBe("legal approved > client open > running")
    expect(events("assignment.removed")).toMatchObject([
      { author: null, data: { requirement: "people", person: lea, reason: "left" } }
    ])
    expect(events("user.removed")).toMatchObject([{ data: lea }])
  })

  it("never asks them again, at a later step or by anyone who chose them", async () => {
    const { api, as, stepId, read } = await started()
    await api.removeUser(lea)
    await api.approve({ stepId }, as("lou"))
    expect((await read())?.step?.waitingOn?.people).toMatchObject([{ id: sam.email }])
    await api.approve({ stepId: stepOf({ run: await read() }) }, bySam)
    expect((await read())?.step).toMatchObject({ key: "again", waitingOn: { people: [{ userId: "mia" }] } })
    const { run } = await api.approve({ stepId: stepOf({ run: await read() }) }, as("mia"))
    expect(run.state).toBe("approved")
    // A renewed run asks whoever was chosen for the old one, without them.
    const renewed = await api.renew({ id: run.id }, as("dana"))
    const on = await api.override({ stepId: stepOf(renewed), decision: "approve", to: "client" }, as("ada"))
    expect(on.run.step?.waitingOn?.people).toMatchObject([{ id: sam.email }])
  })

  it("blocks a step that's left with nobody to ask, and never approves it", async () => {
    const { api, read, events } = await started()
    await api.removeUser(lea)
    await api.removeUser(lou)
    expect(await read()).toMatchObject({ state: "running", blocked: true, step: { key: "legal", state: "open" } })
    expect(events("run.blocked")).toHaveLength(1)
  })

  it("asks nobody in the place of someone who started a run and has gone", async () => {
    const { api, as, read } = await started({ ...review, separate: false })
    await api.removeUser({ userId: "dana" })
    await api.requestChanges({ stepId: stepOf({ run: await read() }) }, as("lea"))
    expect(await read()).toMatchObject({
      blocked: true,
      step: { key: "starter" },
      starter: { name: "Dana Designer" }
    })
  })

  it("keeps their name on what they decided, for when their account is gone too", async () => {
    const { api, as, stepId, id, identity, read } = await started()
    await api.approve({ stepId, note: "Clear." }, as("lea"))
    await api.removeUser(lea)
    // Their account goes after, so nobody can look the name up.
    const { getUsers } = identity
    const withoutLea = async (ids: string[]) => ((await getUsers?.(ids)) ?? []).filter(({ id: user }) => user !== "lea")
    Reflect.set(identity, "getUsers", withoutLea)
    expect((await read())?.steps[0]?.responses).toMatchObject([
      { person: { userId: "lea", name: "Lea Legal" }, note: "Clear.", decision: "approve" }
    ])
    const { entries } = await api.history({ id }, as("ada"))
    expect(entries.find(({ type }) => type === "response.recorded")?.person?.name).toBe("Lea Legal")
    expect(entries.find(({ type }) => type === "person.removed")).toMatchObject({
      person: null,
      about: { name: "Lea Legal" }
    })
  })

  it("adds nothing to a run that has ended, and still isn't asked when it's renewed", async () => {
    const { api, as, id, stepId, read } = await started()
    await api.override({ stepId, decision: "approve", to: "approved" }, as("ada"))
    const before = (await api.history({ id }, as("ada"))).entries.length
    await api.removeUser(lea)
    expect((await api.history({ id }, as("ada"))).entries).toHaveLength(before)
    expect((await read())?.state).toBe("approved")
    const renewed = await api.renew({ id }, as("dana"))
    const on = await api.override({ stepId: stepOf(renewed), decision: "approve", to: "client" }, as("ada"))
    expect(on.run.step?.waitingOn?.people).toMatchObject([{ id: sam.email }])
  })

  it("can be from one organization alone", async () => {
    const { api, as, read, events } = await started()
    await api.removeUser({ userId: "lea", orgId: "globex" })
    expect((await read())?.step?.waitingOn?.people).toMatchObject([lea, lou])
    expect((await api.inbox(undefined, as("lea"))).items).toHaveLength(1)
    await api.removeUser({ userId: "lea", orgId: "acme" })
    expect((await read())?.step?.waitingOn?.people).toMatchObject([lou])
    expect(events("user.removed").map(({ data }) => data)).toEqual([
      { userId: "lea", orgId: "globex" },
      { userId: "lea", orgId: "acme" }
    ])
  })

  it("does some at a time, however many runs name them", async () => {
    const { api, as, events, app } = await started()
    const starts = Array.from({ length: 90 }, (_, index) => ({ ...record, spot: `spot-${index}`, approvers }))
    await api.startMany({ runs: starts.slice(0, 45) as never }, as("dana"))
    await api.startMany({ runs: starts.slice(45) as never }, as("dana"))
    let calls = 1
    while (!(await api.removeUser(lea)).done) {
      calls += 1
    }
    expect(calls).toBe(5)
    await app.deliverEvents()
    expect(events("user.removed")).toHaveLength(1)
    const runs = await app.db.findMany<{ definition: unknown; approvers: unknown }>({ model: runModel })
    expect(runs).toHaveLength(91)
    expect(JSON.stringify(runs.map(({ definition, approvers: chosen }) => [definition, chosen]))).not.toContain('"lea"')
  })

  it("carries on with the next delivery when there's too much for one", async () => {
    const { api, app, id, events } = await started()
    const run = await app.db.findOne<RunRow>({ model: runModel, where: [{ field: "id", value: id }] })
    const old = { ...run, state: "approved", activeKey: null, latestKey: null, starterUserId: "lea" }
    await app.db.createMany({
      model: runModel,
      data: Array.from({ length: 850 }, (_, index) => ({ ...old, id: `old-${index}` }))
    })
    await api.removeUser(lea)
    expect(events("user.removed")).toEqual([])
    await app.deliverEvents()
    expect(events("user.removed")).toHaveLength(1)
    const missed = [
      { field: "starterUserId", value: "lea" },
      { field: "starterLeft", value: false }
    ]
    expect(await app.db.count({ model: runModel, where: missed })).toBe(0)
  })

  it("changes each run once when the server stops halfway and its event comes again", async () => {
    const { api, as, database, id, after, read } = await started()
    database.sqlite.exec(
      `CREATE TRIGGER crash BEFORE DELETE ON ${eventModel} WHEN OLD.type = 'person.forget' ` +
        "BEGIN SELECT RAISE(ABORT, 'The server stopped.'); END"
    )
    await api.removeUser({ userId: "mia" })
    database.sqlite.exec("DROP TRIGGER crash")
    await after(hour)
    const { entries } = await api.history({ id }, as("ada"))
    expect(entries.filter(({ type }) => type === "person.removed")).toHaveLength(1)
    expect((await read())?.step?.key).toBe("legal")
  })

  it("takes them out of the flows an organization made", async () => {
    const app = setup({ review }, { subjects: { design: { flows: ["review"], orgFlows: true, canStart: () => true } } })
    const { api, as, events } = app
    const definition = { name: "Own", steps: [{ key: "legal", requires: [{ people: [lea, lou] }] }] }
    await api.createFlow({ key: "own", subjectTypes: ["design"], definition }, as("ada"))
    await api.removeUser(lea)
    expect(await api.getFlow({ key: "own" }, as("ada"))).toMatchObject({
      version: 2,
      definition: { steps: [{ requires: [{ people: [lou] }] }] }
    })
    expect(events("flow.updated")).toMatchObject([{ author: null }])
  })
})

describe("erase", () => {
  it("leaves nothing that says who a user was, and keeps what was decided", async () => {
    const { api, as, stepId, stored, read, events } = await started()
    await api.approve({ stepId, note: "Lea says it's clear." }, as("lea"))
    await api.removeUser({ userId: "lea", erase: true })
    expect(await stored()).not.toMatch(/"lea"|Lea/)
    const run = await read()
    expect(run?.steps[0]).toMatchObject({
      state: "open",
      responses: [{ decision: "approve", note: null, person: { userId: null, name: null } }]
    })
    expect(pathOf(await api.approve({ stepId }, as("lou")))).toBe("legal approved > client open > running")
    expect(events("user.removed")).toMatchObject([{ data: lea }])
  })

  it("erases a starter and why they cancelled, and whoever the run would have asked", async () => {
    const { api, as, id, stored } = await started()
    await api.cancel({ id, note: "Dana has another idea." }, as("dana"))
    await api.removeUser({ userId: "dana", erase: true })
    await api.removeUser({ userId: "mia", erase: true })
    expect(await stored()).not.toMatch(/"dana"|Dana|"mia"/)
    expect((await api.history({ id }, as("ada"))).entries.map(({ type }) => type)).toContain("run.cancelled")
  })

  it("erases a person by their address, whatever its case", async () => {
    const { api, as, stepId, stored } = await started()
    await api.approve({ stepId }, as("lea"))
    const next = await api.approve({ stepId }, as("lou"))
    await api.approve({ stepId: stepOf(next), note: "Sam likes it." }, bySam)
    expect(await stored()).toMatch(/sam@client\.test/)
    await api.removePerson({ id: "SAM@client.test", erase: true })
    expect(await stored()).not.toMatch(/sam@client\.test|Sam/)
  })
})

describe("removePerson", () => {
  it("takes someone without an account off what waits on them", async () => {
    const { api, as, stepId, read, events } = await started()
    await api.approve({ stepId }, as("lea"))
    const next = await api.approve({ stepId }, as("lou"))
    await api.removePerson({ id: sam.email })
    expect((await read())?.step?.waitingOn?.people).toMatchObject([lea])
    const late = api.approve({ stepId: stepOf(next) }, bySam)
    expect(await refusal(late)).toMatchObject({ code: "FORBIDDEN" })
    expect(events("person.removed")).toMatchObject([{ data: { id: sam.email } }])
  })
})
