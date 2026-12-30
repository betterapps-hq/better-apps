import { eventModel, type BetterApp, type DatabaseLimits } from "better-apps"
import { describe, expect, it } from "vite-plus/test"
import {
  crashOn,
  hour,
  inRequests,
  named,
  pathOf,
  refusal,
  sam,
  setup,
  stepOf,
  stopTheClock,
  type UserId
} from "../test/app.js"
import type { Flow } from "./index.js"
import type { RemoveUserInput } from "./removePeople.js"
import {
  assignmentModel,
  flowModel,
  logModel,
  responseModel,
  runModel,
  stepModel,
  type LogRow,
  type ResponseRow,
  type RunRow
} from "./schema.js"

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

/** Removes someone with everything that takes, as an app's calls and its scheduled job do. */
async function finish(remove: () => Promise<{ done: boolean }>, app: Pick<BetterApp, "deliverEvents">): Promise<void> {
  while (!(await remove()).done) {
    // Each call does some.
  }
  while ((await app.deliverEvents()).delivered > 0) {
    // So does each run of the job.
  }
}

async function started(
  flow: Flow = review,
  audited?: readonly string[],
  chosen: object = approvers,
  limits?: DatabaseLimits
) {
  const app = setup({ review: flow }, limits ? { limits } : {}, audited)
  const { api, as, app: created } = app
  const view = await api.start({ ...record, approvers: chosen } as never, as("dana"))
  /** Every row of every table, as text. */
  const stored = async () =>
    JSON.stringify(
      await Promise.all(
        [flowModel, runModel, stepModel, assignmentModel, responseModel, logModel].map(async (model) =>
          created.db.findMany({ model })
        )
      )
    )
  const read = async (who: UserId = "ada") => (await api.getLatest(record, as(who))).run
  const removeUser = async (input: RemoveUserInput) => finish(async () => api.removeUser(input), created)
  return { ...app, id: view.run.id, stepId: stepOf(view), stored, read, removeUser }
}

describe("removeUser", () => {
  it("takes them off the open step, which is counted again without them", async () => {
    const { api, app, as, stepId, events, read } = await started()
    await api.respond({ decision: "approve", stepId }, as("lou"))
    expect(await api.removeUser(lea)).toEqual({ done: true })
    expect(pathOf({ run: await read() })).toBe("legal approved > client open > running")
    expect(events("assignment.removed")).toMatchObject([
      { author: null, data: { requirement: "people", person: lea, reason: "left" } }
    ])
    await app.deliverEvents()
    expect(events("user.removed")).toMatchObject([{ data: lea }])
  })

  it("never asks them again, at a later step or by anyone who chose them", async () => {
    const { api, as, stepId, read, removeUser } = await started()
    await removeUser(lea)
    await api.respond({ decision: "approve", stepId }, as("lou"))
    expect((await read())?.step?.waitingOn?.people).toMatchObject([{ id: sam.email }])
    await api.respond({ decision: "approve", stepId: stepOf({ run: await read() }) }, bySam)
    expect((await read())?.step).toMatchObject({ key: "again", waitingOn: { people: [{ userId: "mia" }] } })
    const { run } = await api.respond({ decision: "approve", stepId: stepOf({ run: await read() }) }, as("mia"))
    expect(run.state).toBe("approved")
    // A renewed run asks whoever was chosen for the old one, without them.
    const renewed = await api.renew({ runId: run.id }, as("dana"))
    const on = await api.override({ stepId: stepOf(renewed), decision: "approve", to: "client" }, as("ada"))
    expect(on.run.step?.waitingOn?.people).toMatchObject([{ id: sam.email }])
  })

  it("blocks a step that's left with nobody to ask, and never approves it", async () => {
    const { read, events, removeUser } = await started()
    await removeUser(lea)
    await removeUser(lou)
    expect(await read()).toMatchObject({ state: "running", blocked: true, step: { key: "legal", state: "open" } })
    expect(events("run.blocked")).toHaveLength(1)
  })

  it("asks nobody in the place of someone who started a run and has gone", async () => {
    const { api, as, read, removeUser } = await started({ ...review, separate: false })
    await removeUser({ userId: "dana" })
    await api.respond({ decision: "changes", stepId: stepOf({ run: await read() }) }, as("lea"))
    expect(await read()).toMatchObject({
      blocked: true,
      step: { key: "starter" },
      starter: { name: "Dana Designer" }
    })
  })

  it("keeps their name on what they decided, for when their account is gone too", async () => {
    const { api, as, stepId, id, identity, read, removeUser } = await started()
    await api.respond({ decision: "approve", stepId, note: "Clear." }, as("lea"))
    await removeUser(lea)
    // Their account goes after, so nobody can look the name up.
    const { getUsers } = identity
    const withoutLea = async (ids: string[]) => ((await getUsers?.(ids)) ?? []).filter(({ id: user }) => user !== "lea")
    Reflect.set(identity, "getUsers", withoutLea)
    expect((await read())?.steps[0]?.responses).toMatchObject([
      { person: { userId: "lea", name: "Lea Legal" }, note: "Clear.", decision: "approve" }
    ])
    const { entries } = await api.history({ runId: id }, as("ada"))
    expect(entries.find(({ type }) => type === "response.recorded")?.person?.name).toBe("Lea Legal")
    expect(entries.find(({ type }) => type === "person.removed")).toMatchObject({
      person: null,
      about: { name: "Lea Legal" }
    })
  })

  it("adds nothing to a run that has ended, and still isn't asked when it's renewed", async () => {
    const { api, as, id, stepId, read, removeUser } = await started()
    await api.override({ stepId, decision: "approve", to: "approved" }, as("ada"))
    const before = (await api.history({ runId: id }, as("ada"))).entries.length
    await removeUser(lea)
    expect((await api.history({ runId: id }, as("ada"))).entries).toHaveLength(before)
    expect((await read())?.state).toBe("approved")
    const renewed = await api.renew({ runId: id }, as("dana"))
    const on = await api.override({ stepId: stepOf(renewed), decision: "approve", to: "client" }, as("ada"))
    expect(on.run.step?.waitingOn?.people).toMatchObject([{ id: sam.email }])
  })

  it("can be from one organization alone", async () => {
    const { api, as, read, events, removeUser } = await started()
    await removeUser({ userId: "lea", orgId: "globex" })
    expect((await read())?.step?.waitingOn?.people).toMatchObject([lea, lou])
    expect((await api.inbox(undefined, as("lea"))).items).toHaveLength(1)
    await removeUser({ userId: "lea", orgId: "acme" })
    expect((await read())?.step?.waitingOn?.people).toMatchObject([lou])
    expect(events("user.removed").map(({ data }) => data)).toEqual([
      { userId: "lea", orgId: "globex" },
      { userId: "lea", orgId: "acme" }
    ])
  })

  describe("when a delivery may only make so many queries", () => {
    /** Far fewer than any database allows, so a few rows are already too many for one delivery. */
    const mostQueries = 100

    /** An app that hears when someone's gone, and nothing else, so only approvals' own queries count. */
    async function limited(flow: Flow = review, chosen?: object) {
      const app = await started(flow, ["user.removed"], chosen, { queriesPerRequest: mostQueries })
      return { ...app, inRequest: inRequests(app.database), inDelivery: inRequests(app.database, mostQueries) }
    }

    type Limited = Awaited<ReturnType<typeof limited>>

    /** Runs the job in a request each time until someone's gone, and returns how many that took. */
    async function deliverWithin({ app, inDelivery, errors, events, after }: Limited): Promise<number> {
      let deliveries = 0
      while (events("user.removed").length === 0 && deliveries < 60) {
        deliveries += 1
        // A delivery that fails is tried again within the hour.
        await inDelivery(async () => after(hour))
      }
      expect(errors).toEqual([])
      expect(events("user.removed")).toHaveLength(1)
      expect(await app.db.count({ model: eventModel })).toBe(0)
      return deliveries
    }

    /** Removes someone with a request for each call too. */
    async function removeWithin(made: Limited, input: RemoveUserInput) {
      const { api, inRequest } = made
      let calls = 1
      while (!(await inRequest(async () => api.removeUser(input))).done) {
        calls += 1
      }
      return { calls, deliveries: await deliverWithin(made) }
    }

    async function startSome({ api, as }: Limited, count: number) {
      const runs = Array.from({ length: count }, (_, index) => ({ ...record, spot: `spot-${index}`, approvers }))
      await api.startMany({ runs: runs as never }, as("dana"))
    }

    /** Copies a run that has ended, as an app that's been going for years has. */
    async function addOld({ app, id }: Limited, count: number, changes: Partial<RunRow> = {}) {
      const run = await app.db.findOne<RunRow>({ model: runModel, where: [{ field: "id", value: id }] })
      const old = { ...run, state: "approved", stepId: null, activeKey: null, latestKey: null, ...changes }
      await app.db.createMany({
        model: runModel,
        data: Array.from({ length: count }, (_, index) => ({ ...old, id: `old-${index}` }))
      })
    }

    const listed = async ({ app }: Limited) =>
      JSON.stringify(
        (await app.db.findMany<RunRow>({ model: runModel })).map(({ definition, approvers: chosen }) => [
          definition,
          chosen
        ])
      )

    it("takes them off many open steps", async () => {
      const made = await limited()
      await startSome(made, 20)
      const { calls } = await removeWithin(made, lea)
      expect(calls).toBeGreaterThan(1)
      expect(await listed(made)).not.toContain('"lea"')
    })

    // What the first run takes grows with how many people it asks next, so some leave too little for the second.
    it.each([15, 45, 75, 110])(
      "takes them off a run that asks 110 people next, after one that asks %i",
      async (first) => {
        const some = (who: string, count: number) =>
          Array.from({ length: count }, (_, index) => ({ userId: `${who}-${index}` }))
        const everyone = { key: "everyone", requires: [{ chosen: "members" }, { people: some("board", 10) }] }
        const asking = (count: number) => ({ ...approvers, members: some("member", count - 10) })
        const made = await limited({ name: "Review", steps: [review.steps[1], everyone] }, asking(first))
        const { api, app, as, stepId } = made
        const other = await api.start({ ...record, spot: "other", approvers: asking(110) } as never, as("dana"))
        for (const [index, id] of [stepId, stepOf(other)].entries()) {
          await api.respond({ decision: "approve", stepId: id }, bySam)
          // Steps are taken by when they're due.
          const update = { dueBy: new Date(Date.UTC(2030, index)) }
          await app.db.updateMany({ model: assignmentModel, where: [{ field: "stepId", value: id }], update })
        }
        await removeWithin(made, lea)
        expect(await listed(made)).not.toContain('"lea"')
        expect(await app.db.count({ model: assignmentModel, where: [{ field: "userId", value: "member-0" }] })).toBe(2)
      }
    )

    it("takes them out of many runs that would have asked them later", async () => {
      const made = await limited()
      await startSome(made, 40)
      const { calls, deliveries } = await removeWithin(made, { userId: "mia" })
      expect(calls).toBe(1)
      expect(deliveries).toBeGreaterThan(1)
      expect(await listed(made)).not.toContain('"mia"')
    })

    it("leaves a run that moves on to a step with many people for a delivery of its own", async () => {
      const crowd = Array.from({ length: 150 }, (_, index) => ({ userId: `member-${index}` }))
      const made = await limited({
        name: "Review",
        steps: [
          { key: "client", requires: [{ chosen: "client" }] },
          { key: "again", requires: [{ people: [lou, { userId: "mia" }], count: "all" }] },
          { key: "everyone", requires: [{ people: crowd.slice(0, 100) }, { key: "rest", people: crowd.slice(100) }] }
        ]
      })
      const { api, app, as } = made
      await startSome(made, 12)
      expect(await api.removeUser({ userId: "mia" })).toEqual({ done: true })
      // Before the rest is done, half of the runs get to the step that asks them.
      const { items } = await api.inbox({ limit: 6 }, as("lea"))
      for (const item of items) {
        const next = await api.respond({ decision: "approve", stepId: stepOf(item) }, as("lea"))
        await api.respond({ decision: "approve", stepId: stepOf(next) }, as("lou"))
      }
      await deliverWithin(made)
      expect(await listed(made)).not.toContain('"mia"')
      const asked = [{ field: "userId", value: "member-0" }]
      expect(await app.db.count({ model: assignmentModel, where: asked })).toBe(6)
    })

    it("takes them out of many runs that have ended", async () => {
      const made = await limited()
      await addOld(made, 100)
      await removeWithin(made, { userId: "mia", erase: true })
      expect(await listed(made)).not.toContain('"mia"')
    })

    it("goes through every run when few of them name them", async () => {
      const made = await limited()
      await addOld(made, 1200, { starterUserId: "gus" })
      const { deliveries } = await removeWithin(made, { userId: "gus" })
      expect(deliveries).toBeGreaterThan(1)
      const missed = [
        { field: "starterUserId", value: "gus" },
        { field: "starterLeft", value: false }
      ]
      expect(await made.app.db.count({ model: runModel, where: missed })).toBe(0)
    })

    it("erases more notes than one delivery has queries", async () => {
      const made = await limited()
      const { api, app, as, id, stored } = made
      await api.cancel({ runId: id, note: "Not now." }, as("ada"))
      const [entry] = await app.db.findMany<LogRow>({
        model: logModel,
        where: [{ field: "type", value: "run.cancelled" }]
      })
      await app.db.createMany({
        model: logModel,
        data: Array.from({ length: 120 }, (_, index) => ({
          ...entry,
          id: `note-${index}`,
          number: 1000 + index,
          userId: "lea",
          details: { note: "Lea has another idea." }
        }))
      })
      await removeWithin(made, { ...lea, erase: true })
      expect(await stored()).not.toMatch(/"lea"|Lea/)
    })

    it("takes them out of many flows an organization made", async () => {
      const made = await limited()
      const definition = { name: "Own", steps: [{ key: "legal", requires: [{ people: [lea, { userId: "mia" }] }] }] }
      await made.app.db.createMany({
        model: flowModel,
        data: Array.from({ length: 60 }, (_, index) => ({
          orgId: "acme",
          key: `own-${index}`,
          name: "Own",
          subjectTypes: ["design"],
          definition,
          enabled: true,
          version: 1
        }))
      })
      await removeWithin(made, { userId: "mia" })
      expect(JSON.stringify(await made.app.db.findMany({ model: flowModel }))).not.toContain('"mia"')
    })
  })

  it("keeps two people who leave at the same time from bringing each other back", async () => {
    const both = { ...review, steps: [review.steps[1], review.steps[0]] } as const satisfies Flow
    const { api, app, as, stepId, stored } = await started(both)
    await api.override({ stepId, decision: "approve", to: "approved" }, as("ada"))
    await Promise.all([lea, lou].map(async (who) => api.removeUser({ ...who, erase: true })))
    // Two runs of the job, each with one of them to forget.
    await Promise.all([app.deliverEvents(), app.deliverEvents()])
    expect(await stored()).not.toMatch(/"lea"|"lou"/)
  })

  it("changes each run once when the server stops halfway and its event comes again", async () => {
    const { app, api, as, database, id, after, read, removeUser } = await started()
    const recover = crashOn({ app, database }, ["person.forget"])
    await removeUser({ userId: "mia" })
    recover()
    await after(hour)
    const { entries } = await api.history({ runId: id }, as("ada"))
    expect(entries.filter(({ type }) => type === "person.removed")).toHaveLength(1)
    expect((await read())?.step?.key).toBe("legal")
  })

  it("takes them out of the flows an organization made", async () => {
    const app = setup({ review }, { subjects: { design: { flows: ["review"], orgFlows: true, canStart: () => true } } })
    const { api, as, events } = app
    const definition = { name: "Own", steps: [{ key: "legal", requires: [{ people: [lea, lou] }] }] }
    await api.createFlow({ key: "own", subjectTypes: ["design"], definition }, as("ada"))
    await finish(async () => api.removeUser(lea), app.app)
    expect(await api.getFlow({ flow: "own" }, as("ada"))).toMatchObject({
      flow: { version: 2, definition: { steps: [{ requires: [{ people: [lou] }] }] } }
    })
    expect(events("flow.updated")).toMatchObject([{ author: null }])
  })
})

describe("erase", () => {
  it("leaves nothing that says who a user was, and keeps what was decided", async () => {
    const { api, app, as, stepId, stored, read, events, removeUser } = await started()
    await api.respond({ decision: "approve", stepId, note: "Lea says it's clear." }, as("lea"))
    const sentHash = async () => (await app.db.findMany<ResponseRow>({ model: responseModel }))[0]?.sentHash
    expect(await sentHash()).toEqual(expect.any(String))
    await removeUser({ userId: "lea", erase: true })
    expect(await stored()).not.toMatch(/"lea"|Lea/)
    // It would say whether a guess at their note is right.
    expect(await sentHash()).toBeNull()
    const run = await read()
    expect(run?.steps[0]).toMatchObject({
      state: "open",
      responses: [{ decision: "approve", note: null, person: { userId: null, name: null } }]
    })
    expect(pathOf(await api.respond({ decision: "approve", stepId }, as("lou")))).toBe(
      "legal approved > client open > running"
    )
    expect(events("user.removed")).toMatchObject([{ data: lea }])
  })

  it("erases a starter and why they cancelled, and whoever the run would have asked", async () => {
    const { api, as, id, stored, removeUser } = await started()
    await api.cancel({ runId: id, note: "Dana has another idea." }, as("dana"))
    await removeUser({ userId: "dana", erase: true })
    await removeUser({ userId: "mia", erase: true })
    expect(await stored()).not.toMatch(/"dana"|Dana|"mia"/)
    expect((await api.history({ runId: id }, as("ada"))).entries.map(({ type }) => type)).toContain("run.cancelled")
  })

  it("erases a person by their address, whatever its case", async () => {
    const { api, app, as, stepId, stored } = await started()
    await api.respond({ decision: "approve", stepId }, as("lea"))
    const next = await api.respond({ decision: "approve", stepId }, as("lou"))
    await api.respond({ decision: "approve", stepId: stepOf(next), note: "Sam likes it." }, bySam)
    expect(await stored()).toMatch(/sam@client\.test/)
    await finish(async () => api.removePerson({ id: "SAM@client.test", erase: true }), app)
    expect(await stored()).not.toMatch(/sam@client\.test|Sam/)
  })
})

describe("removePerson", () => {
  it("takes someone without an account off what waits on them", async () => {
    const { api, app, as, stepId, read, events } = await started()
    await api.respond({ decision: "approve", stepId }, as("lea"))
    const next = await api.respond({ decision: "approve", stepId }, as("lou"))
    await finish(async () => api.removePerson({ id: sam.email }), app)
    expect((await read())?.step?.waitingOn?.people).toMatchObject([lea])
    const late = api.respond({ decision: "approve", stepId: stepOf(next) }, bySam)
    expect(await refusal(late)).toMatchObject({ code: "FORBIDDEN" })
    expect(events("person.removed")).toMatchObject([{ data: { id: sam.email } }])
  })
})
