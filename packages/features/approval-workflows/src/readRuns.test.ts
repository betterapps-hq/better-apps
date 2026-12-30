import { describe, expect, it } from "vite-plus/test"
import { linkFor, named, pathOf, refusal, sam, setup, setupVersioned, stepOf, visit, type UserId } from "../test/app.js"
import type { Flow, WorkflowsOptions } from "./index.js"

const record = { subjectType: "design", subjectId: "acme-site", flow: "review" } as const
const page = { ...record, subjectType: "page" } as const

const review = {
  name: "Review",
  steps: [
    { key: "legal", requires: [{ group: "legal" }] },
    { key: "client", requires: [{ group: "finance", count: "all" }] }
  ]
} as const satisfies Flow
const short = { name: "Short", steps: [{ key: "legal", requires: [{ group: "legal" }] }] } as const satisfies Flow

function reviewing(extra: Partial<Omit<WorkflowsOptions, "flows">> = {}) {
  const app = setup({ review, other: short }, extra)
  app.given.groups.finance = [sam, { userId: "cleo" }]
  return app
}

describe("get", () => {
  it("shows admins and colleagues everything, and only admins addresses and why a run is blocked", async () => {
    const app = reviewing()
    const { api, as, given } = app
    given.groups.legal = [{ userId: "lea" }]
    const started = await api.start({ ...record, title: "Homepage" }, as("dana"))
    await api.respond({ decision: "approve", stepId: stepOf(started), note: "Clear." }, as("lea"))
    const [admin, colleague] = await Promise.all([api.getLatest(record, as("ada")), api.getLatest(record, as("max"))])
    const samAs = { userId: null, name: "Sam Client", image: null }
    expect(admin.run?.step?.waitingOn?.people[1]).toEqual({ ...samAs, id: sam.email, email: sam.email })
    expect(colleague.run?.step?.waitingOn?.people[1]).toEqual({ ...samAs, id: null, email: null })
    expect(colleague.run?.steps[0]?.responses).toMatchObject([{ note: "Clear.", person: { userId: "lea" } }])
    expect([admin.viewer.canManage, colleague.viewer.canManage]).toEqual([true, false])
    expect(JSON.stringify(colleague)).not.toContain(sam.email)
    await api.respond({ decision: "abstain", stepId: stepOf(admin) }, as("cleo"))
    await api.respond({ decision: "abstain", stepId: stepOf(admin) }, { author: named(sam) })
    expect((await api.getLatest(record, as("ada"))).run?.blockedBy).toEqual({ requirements: ["finance"] })
    expect((await api.getLatest(record, as("max"))).run).toMatchObject({ blocked: true, blockedBy: null })
  })

  it("still shows someone what they said once they lose the role that asked them", async () => {
    const flow = {
      name: "Manager",
      steps: [{ key: "manager", requires: [{ role: "account-manager" }, { group: "legal" }] }]
    } as const satisfies Flow
    const { api, app, identity } = setup({ review: flow })
    const booking = { subjectType: "booking", subjectId: "solo-1", flow: "review" } as const
    const { run } = await api.start(booking, {})
    const cleo = identity.actor("cleo")
    const id = run.id
    const responded = await api.respond(
      { decision: "approve", stepId: stepOf({ run }) },
      { actor: { ...cleo, roles: ["account-manager"] } }
    )
    const later = await api.get({ runId: id }, { actor: cleo })
    expect(responded.run.steps).toHaveLength(1)
    expect(later.run?.steps[0]?.responses).toMatchObject([{ decision: "approve", person: { userId: "cleo" } }])
    expect(await refusal(api.get({ runId: id }, { actor: identity.actor("gus") }))).toMatchObject({ code: "NOT_FOUND" })
    expect(await app.db.count({ model: "workflows.response" })).toBe(1)
  })

  it("shows a client its own step and answers, and nothing about the others", async () => {
    const { api, as, from } = reviewing()
    const started = await api.start({ ...record, title: "Homepage" }, as("dana"))
    const link = linkFor("acme-site")
    // Nothing has asked Sam yet, so there's nothing to say, and nothing they could do about it.
    expect(await api.getLatest(record, from(link))).toMatchObject({
      run: null,
      viewer: { canStart: false, canRespond: false }
    })
    await api.respond({ decision: "approve", stepId: stepOf(started), note: "Secret." }, as("lea"))
    const { run, viewer } = await api.getLatest(record, from(link))
    expect(run).toMatchObject({
      title: "Homepage",
      state: "running",
      data: null,
      starter: null,
      step: { key: "client" }
    })
    expect(run?.steps.map(({ key }) => key)).toEqual(["client"])
    expect(run?.step?.waitingOn?.people).toEqual([
      { userId: null, id: null, name: "Sam Client", image: null, email: null }
    ])
    expect(viewer).toMatchObject({ canRespond: true, canManage: false })
    expect(JSON.stringify({ run, viewer })).not.toMatch(/Secret|legal|lea|client\.test/)
    await api.respond({ decision: "approve", stepId: stepOf({ run }), note: "Cleo's." }, as("cleo"))
    expect(JSON.stringify(await api.getLatest(record, from(link)))).not.toContain("Cleo")
  })

  it("lets someone asked by their account see the record while the run is open, unless the app says not to", async () => {
    const { api, as, app, identity } = reviewing()
    const started = await api.start(record, as("dana"))
    const cleo = identity.actor("cleo")
    const request = visit([], identity.headers("cleo"))
    const site = { subjectType: "design", subjectId: "acme-site" }
    expect(await refusal(api.getLatest(record, { request }))).toMatchObject({ code: "NOT_FOUND" })
    await api.respond({ decision: "approve", stepId: stepOf(started) }, as("lea"))
    const { run } = await api.getLatest(record, { request })
    expect(run?.step?.key).toBe("client")
    // Another feature's action sees the same share.
    const { subjects } = app
    expect(await subjects.canView(cleo, site, { request })).toBe(true)
    expect(await subjects.canView(cleo, site)).toBe(false)
    expect(await subjects.canView(cleo, { ...site, subjectId: "acme-other" }, { request })).toBe(false)
    expect((await subjects.getVisitor(site, { actor: cleo, request })).shares).toEqual([
      { metadata: { runId: run?.id }, person: null }
    ])
    await api.cancel({ runId: run?.id ?? "" }, as("dana"))
    expect(await subjects.canView(cleo, site, { request })).toBe(false)
  })

  it("lets nobody see a record because it asks them when `approversCanView` is false", async () => {
    const rules = { flows: ["review"], canStart: () => true, approversCanView: false }
    const { api, as, app, identity } = reviewing({ subjects: { design: rules } })
    const started = await api.start(record, as("dana"))
    await api.respond({ decision: "approve", stepId: stepOf(started) }, as("lea"))
    const request = visit([], identity.headers("cleo"))
    const site = { subjectType: "design", subjectId: "acme-site" }
    expect(await app.subjects.canView(identity.actor("cleo"), site, { request })).toBe(false)
  })

  it("shows a visitor to a public record, or someone with a link, nothing about its approvals", async () => {
    const { api, as, from, send } = reviewing()
    const { run } = await api.start(page, as("dana"))
    const none = { approved: false, latest: null }
    const visitor = { actor: null }
    expect(await api.getLatest(page, visitor)).toEqual({
      run: null,
      viewer: { author: null, canStart: false, canRespond: false, canManage: false, response: null }
    })
    expect((await api.list({ subjectType: "page", subjectId: "acme-site" }, visitor)).runs).toEqual([])
    expect(await refusal(api.get({ runId: run?.id ?? "" }, visitor))).toMatchObject({ code: "UNAUTHENTICATED" })
    expect(await refusal(api.history({ runId: run?.id ?? "" }, visitor))).toMatchObject({ code: "UNAUTHENTICATED" })
    // It says the same about a run that doesn't exist.
    expect(await refusal(api.get({ runId: "gone" }, visitor))).toMatchObject({ code: "UNAUTHENTICATED" })
    expect(await refusal(api.history({ runId: "gone" }, visitor))).toMatchObject({ code: "UNAUTHENTICATED" })
    expect(await api.status(page, visitor)).toEqual(none)
    // Someone signed in elsewhere sees no more, and a member of its organization does.
    expect((await api.getLatest(page, as("gus"))).run).toBeNull()
    expect(await api.status(page, as("gus"))).toEqual(none)
    expect((await api.getLatest(page, as("max"))).run?.id).toBe(run?.id)
    expect(await api.status(page, as("max"))).toMatchObject({ latest: { id: run?.id, state: "running" } })
    expect((await send("GET /subjects/design/acme-site/flows/review/status")).status).toBe(401)
    await api.start(record, as("dana"))
    const link = { ...linkFor("acme-site"), person: null }
    expect(await api.status(record, from(link))).toEqual(none)
    expect((await api.statusMany({ records: [record] }, from(link))).statuses).toEqual([none])
  })

  it("tells someone whose link lets them respond how the run they're asked by stands", async () => {
    const { api, as, from } = reviewing()
    const started = await api.start(record, as("dana"))
    const client = from(linkFor("acme-site"))
    // The step that asks for them hasn't opened, so the run is still nothing to them.
    expect(await api.status(record, client)).toEqual({ approved: false, latest: null })
    await api.respond({ decision: "approve", stepId: stepOf(started) }, as("lea"))
    expect(await api.status(record, client)).toMatchObject({ approved: false, latest: { state: "running" } })
  })

  it("follows `canSeeStep`, and hides where a run went when that's hidden", async () => {
    const { api, as } = reviewing({
      canSeeStep: ({ actor, step }) => {
        if (step.key === "client" && actor?.userId === "max") {
          return false
        }
        return actor?.userId === "cleo" ? true : undefined
      }
    })
    const started = await api.start(record, as("dana"))
    await api.respond({ decision: "approve", stepId: stepOf(started) }, as("lea"))
    const hidden = await api.getLatest(record, as("max"))
    expect(hidden.run).toMatchObject({ step: null, steps: [{ key: "legal", ledTo: null }] })
    const { entries } = await api.history({ runId: hidden.run?.id ?? "" }, as("max"))
    expect(JSON.stringify(entries)).not.toContain("client")
    expect((await api.getLatest(record, as("cleo"))).run?.steps.map(({ key }) => key)).toEqual(["legal", "client"])
  })

  it("says whether someone can start another once a run has ended", async () => {
    const { api, as } = reviewing()
    expect(await api.getLatest(record, as("dana"))).toMatchObject({ run: null, viewer: { canStart: true } })
    const { run, viewer } = await api.start(record, as("dana"))
    expect(viewer.canStart).toBe(false)
    const cancelled = await api.cancel({ runId: run?.id ?? "" }, as("dana"))
    expect(cancelled.viewer.canStart).toBe(true)
    await api.start(record, as("dana"))
    expect((await api.get({ runId: run?.id ?? "" }, as("dana"))).viewer.canStart).toBe(false)
  })
})

describe("getLatest", () => {
  it("says there's no run yet, unless this type of record can never have the flow", async () => {
    const { api, as } = setup(
      { review, other: short },
      { subjects: { design: { flows: ["review"], canStart: () => true } } }
    )
    expect(await api.getLatest(record, as("dana"))).toMatchObject({ run: null, viewer: { canStart: true } })
    expect(await api.status(record, as("dana"))).toEqual({ approved: false, latest: null })
    for (const flow of ["other", "nope"] as never[]) {
      expect(await refusal(api.getLatest({ ...record, flow }, as("dana")))).toMatchObject({ code: "NOT_FOUND" })
      expect(await refusal(api.status({ ...record, flow }, as("dana")))).toMatchObject({ code: "NOT_FOUND" })
    }
    // Someone who can't see the record learns nothing about its flows.
    const [known, unknown] = await Promise.all([
      refusal(api.getLatest({ ...record, flow: "nope" as never }, as("gus"))),
      refusal(api.getLatest(record, as("gus")))
    ])
    expect(known).toEqual(unknown)
  })
})

describe("list", () => {
  it("pages through a record's runs, the latest first, and narrows them", async () => {
    const { api, as } = reviewing()
    const site = { subjectType: "design", subjectId: "acme-site" } as const
    const at = (minute: number) => ({ ...as("dana"), createdAt: new Date(Date.UTC(2026, 2, 1, 9, minute)) })
    const first = await api.start({ ...record, spot: "1" }, at(1))
    await api.cancel({ runId: first.run?.id ?? "" }, as("dana"))
    await api.start({ ...record, spot: "1" }, at(2))
    await api.start({ ...record, spot: "2" }, at(3))
    await api.start({ ...record, flow: "other" }, at(3))
    const spots = (list: { runs: { run: { spot: string | null; state: string } | null }[] }) =>
      list.runs.map(({ run }) => `${run?.spot} ${run?.state}`)
    const one = await api.list({ ...site, limit: 3 }, as("dana"))
    const two = await api.list({ ...site, limit: 3, cursor: one.cursor ?? "" }, as("dana"))
    expect([...spots(one), ...spots(two)].sort()).toEqual(["1 cancelled", "1 running", "2 running", "null running"])
    expect(two.cursor).toBeNull()
    expect(spots(await api.list({ ...site, spot: "1", latest: true }, as("dana")))).toEqual(["1 running"])
    expect(spots(await api.list({ ...site, open: false }, as("dana")))).toEqual(["1 cancelled"])
    expect(spots(await api.list({ ...site, flow: "other" }, as("dana")))).toEqual(["null running"])
    expect(await refusal(api.list(site, as("gus")))).toMatchObject({ code: "NOT_FOUND" })
    expect(await refusal(api.list({ ...site, cursor: "nonsense" }, as("dana")))).toMatchObject({
      code: "INVALID_INPUT"
    })
  })

  it("lists an organization's runs for its admins, and any for the server", async () => {
    const { api, as, given } = reviewing()
    given.groups.legal = []
    await api.start(record, as("dana"))
    given.groups.legal = [{ userId: "lea" }]
    await api.start({ ...record, spot: "2" }, as("dana"))
    await api.start({ ...record, subjectId: "globex-1" }, as("gus"))
    const subjects = async (userId?: UserId) =>
      (await api.list({}, userId && as(userId))).runs.map(({ run }) => run?.subjectId).sort()
    expect(await subjects("ada")).toEqual(["acme-site", "acme-site"])
    expect(await subjects("gus")).toEqual(["globex-1"])
    expect(await subjects()).toEqual(["acme-site", "acme-site", "globex-1"])
    expect((await api.list({ orgId: "globex" })).runs).toHaveLength(1)
    expect((await api.list({ blocked: true }, as("ada"))).runs).toMatchObject([{ run: { spot: null, blocked: true } }])
    expect(await refusal(api.list({}, as("dana")))).toMatchObject({ code: "FORBIDDEN" })
    expect(await refusal(api.list({}, { actor: null }))).toMatchObject({ code: "UNAUTHENTICATED" })
    expect(await refusal(api.list({ subjectType: "design" }))).toMatchObject({ code: "INVALID_INPUT" })
  })
})

describe("listCheckRuns", () => {
  it("finds the open runs waiting on a check, the soonest deadline first", async () => {
    const checked = (hours: number) =>
      ({
        name: "Checked",
        steps: [{ key: "brand", requires: [{ check: "brand" }], deadline: { dueAfter: hours * 3600 } }]
      }) as const satisfies Flow
    const { api, as } = setup({ slow: checked(9), quick: checked(1) })
    await api.start({ ...record, flow: "slow" }, as("dana"))
    await api.start({ ...record, flow: "quick" }, as("dana"))
    const first = await api.listCheckRuns({ check: "brand", limit: 1 })
    const second = await api.listCheckRuns({ check: "brand", limit: 1, cursor: first.cursor ?? "" })
    expect([...first.runs, ...second.runs].map(({ run }) => run?.flow)).toEqual(["quick", "slow"])
    expect(second.cursor).toBeNull()
    expect(JSON.stringify(first)).not.toContain("code")
    expect((await api.listCheckRuns({ check: "payment" })).runs).toEqual([])
  })

  it("is for the admins of the organization the runs are in, and any for the server", async () => {
    const only = { name: "Checked", steps: [{ key: "brand", requires: [{ check: "brand" }] }] } as const satisfies Flow
    const { api, as } = setup({ review: only })
    await api.start(record, as("dana"))
    await api.start({ ...record, subjectId: "globex-1" }, as("gus"))
    const subjects = async (userId?: UserId) =>
      (await api.listCheckRuns({ check: "brand" }, userId && as(userId))).runs.map(({ run }) => run.subjectId).sort()
    expect(await subjects("ada")).toEqual(["acme-site"])
    expect(await subjects("gus")).toEqual(["globex-1"])
    expect(await subjects()).toEqual(["acme-site", "globex-1"])
    expect((await api.listCheckRuns({ check: "brand", orgId: "acme" })).runs).toHaveLength(1)
    const refused = async (input: object, caller: object) =>
      (await refusal(api.listCheckRuns({ check: "brand", ...input }, caller))).code
    expect(await refused({}, as("dana"))).toBe("FORBIDDEN")
    expect(await refused({}, { actor: null })).toBe("UNAUTHENTICATED")
    expect(await refused({ orgId: "acme" }, as("ada"))).toBe("INVALID_INPUT")
  })
})

describe("whether something is approved", () => {
  const approve = async ({ api, as }: ReturnType<typeof reviewing>, input: { version?: string; spot?: string }) => {
    const started = await api.start({ ...record, flow: "other", ...input }, as("dana"))
    return api.respond({ decision: "approve", stepId: stepOf(started) }, as("lea"))
  }
  const other = { ...record, flow: "other" } as const

  it("counts the last run decided for that version, flow and spot", async () => {
    const app = reviewing()
    const { api, as } = app
    await approve(app, { version: "1" })
    expect((await api.requireApproval({ ...other, version: "1" })).version).toBe("1")
    for (const wrong of [
      { ...other, version: "2" },
      { ...record, version: "1" },
      { ...other, version: "1", spot: "frame:1" }
    ]) {
      expect(await refusal(api.requireApproval(wrong))).toEqual({
        code: "NOT_APPROVED",
        message: "This isn't approved."
      })
    }
    expect(await refusal(api.requireApproval(other))).toMatchObject({ code: "INVALID_INPUT" })
    expect(await api.status(other, as("dana"))).toMatchObject({ approved: false, latest: { state: "approved" } })
  })

  it("isn't changed by starting or cancelling another run, and is by a rejection", async () => {
    const app = reviewing()
    const { api, as } = app
    await approve(app, { version: "1" })
    const input = { ...other, version: "1" }
    const again = await api.start(input, as("dana"))
    expect(await api.status(input, as("dana"))).toMatchObject({ approved: true, latest: { state: "running" } })
    await api.cancel({ runId: again.run?.id ?? "" }, as("dana"))
    expect(await api.status(input, as("dana"))).toMatchObject({ approved: true, latest: { state: "cancelled" } })
    const third = await api.start(input, as("dana"))
    await api.respond({ decision: "reject", stepId: stepOf(third) }, as("lea"))
    expect(await api.status(input, as("dana"))).toMatchObject({ approved: false, latest: { state: "rejected" } })
  })

  it("answers the app about an approved record, whoever the app is asking for", async () => {
    const { api, as } = setup({ other: short })
    const { run } = await api.start({ ...record, flow: "other", approvers: undefined }, as("dana"))
    await api.respond({ decision: "approve", stepId: stepOf({ run }) }, as("lea"))
    const input = { ...record, flow: "other" } as const
    // Neither can see the record, let alone the run.
    for (const caller of [as("gus"), { actor: null }, { request: visit([]) }]) {
      const approved = await api.requireApproval(input, caller)
      expect(approved).toMatchObject({ id: run?.id, state: "approved", starter: { userId: "dana" } })
      expect(approved.steps).toHaveLength(1)
    }
  })

  it("counts a run without a version for the record as a whole, and for no version of it", async () => {
    const app = reviewing()
    await approve(app, {})
    expect((await app.api.requireApproval(other)).state).toBe("approved")
    expect(await refusal(app.api.requireApproval({ ...other, version: "9" }))).toMatchObject({ code: "NOT_APPROVED" })
    expect(await app.api.status({ ...other, version: "9" }, app.as("dana"))).toMatchObject({ approved: false })
  })

  it("asks about the version the app says there is now, when a call names none", async () => {
    const { api, as, now } = setupVersioned({ review: short }, "1")
    const { run } = await api.start(record, as("dana"))
    await api.respond({ decision: "approve", stepId: stepOf({ run }) }, as("lea"))
    expect(await api.requireApproval(record)).toMatchObject({ id: run.id, version: "1" })
    expect(await api.status(record, as("dana"))).toMatchObject({ approved: true })
    now.version = "2"
    expect(await refusal(api.requireApproval(record))).toMatchObject({ code: "NOT_APPROVED" })
    expect((await api.statusMany({ records: [record] }, as("dana"))).statuses).toMatchObject([{ approved: false }])
    expect(await api.requireApproval({ ...record, version: "1" })).toMatchObject({ id: run.id })
    now.version = null
    expect(await refusal(api.requireApproval(record))).toMatchObject({ code: "NOT_APPROVED" })
  })

  it("runs out at `validUntil`", async () => {
    const { api, as } = reviewing()
    const validUntil = new Date("2026-06-01T00:00:00.000Z")
    const started = await api.start({ ...other, validUntil }, { createdAt: new Date("2026-05-01T00:00:00.000Z") })
    await api.respond({ decision: "approve", stepId: stepOf(started) }, as("lea"))
    const at = (createdAt: Date) => ({ ...as("dana"), createdAt })
    expect(await api.status(other, at(new Date("2026-05-31T23:59:59.000Z")))).toMatchObject({ approved: true })
    expect(await api.status(other, at(validUntil))).toMatchObject({ approved: false, latest: { state: "lapsed" } })
    expect((await api.getLatest(other, at(validUntil))).run?.state).toBe("lapsed")
  })

  it("answers for a list in order, and says nothing about records the caller can't see", async () => {
    const app = reviewing()
    await approve(app, {})
    const { statuses } = await app.api.statusMany(
      { records: [other, { ...other, subjectId: "globex-1" }, { ...other, subjectId: "acme-none" }] },
      app.as("dana")
    )
    expect(statuses).toMatchObject([{ approved: true }, null, { approved: false, latest: null }])
  })

  it("isn't something a browser can ask to have enforced", async () => {
    const { send, identity } = reviewing()
    expect((await send("POST /requireApproval", other, identity.headers("ada"))).status).toBe(404)
  })
})

describe("cancel", () => {
  it("is for whoever started a run and its admins", async () => {
    const { api, as, events } = reviewing()
    const { run } = await api.start(record, as("dana"))
    const id = run?.id ?? ""
    expect(await refusal(api.cancel({ runId: id }, as("lea")))).toMatchObject({ code: "FORBIDDEN" })
    expect(await refusal(api.cancel({ runId: id }, as("gus")))).toMatchObject({ code: "NOT_FOUND" })
    expect(await refusal(api.cancel({ runId: id }, { actor: null }))).toMatchObject({ code: "UNAUTHENTICATED" })
    const cancelled = await api.cancel({ runId: id, note: "Client left." }, as("ada"))
    expect(pathOf(cancelled)).toBe("legal cancelled > cancelled")
    expect(cancelled.run?.steps[0]?.waitingOn).toEqual({ people: [], roles: [], checks: [] })
    // The first cancellation counts, so this one's note isn't kept.
    await api.cancel({ runId: id, note: "Never mind." }, as("dana"))
    expect(events("run.cancelled")).toMatchObject([
      {
        author: { userId: "ada" },
        data: { run: { state: "cancelled" }, step: { key: "legal", state: "cancelled" }, note: "Client left." }
      }
    ])
    const { entries } = await api.history({ runId: id }, as("dana"))
    expect(JSON.stringify(entries)).not.toContain("Never mind.")
    expect(entries[0]).toMatchObject({
      type: "run.cancelled",
      person: { userId: "ada" },
      details: { note: "Client left." }
    })
  })

  it("refuses a run that has been decided", async () => {
    const { api, as } = reviewing()
    const started = await api.start({ ...record, flow: "other" }, as("dana"))
    await api.respond({ decision: "approve", stepId: stepOf(started) }, as("lea"))
    expect(await refusal(api.cancel({ runId: started.run?.id ?? "" }, as("dana")))).toMatchObject({ code: "CLOSED" })
  })
})
