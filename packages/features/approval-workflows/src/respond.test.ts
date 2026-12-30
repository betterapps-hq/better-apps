import { eventModel } from "better-apps"
import { describe, expect, it } from "vite-plus/test"
import { linkFor, named, pathOf, refusal, sam, setup, stepOf, visit, type Link, type UserId } from "../test/app.js"
import { WorkflowsError, type Flow } from "./index.js"
import type { ResponseRow } from "./schema.js"

const record = { subjectType: "design", subjectId: "acme-site", flow: "review" } as const

const flowOf = (...steps: Flow["steps"]): Flow => ({ name: "Review", steps })
const legal = { key: "legal", requires: [{ group: "legal" }] }
const both = { key: "legal", requires: [{ group: "legal", count: 2 }] }
const client = { key: "client", requires: [{ group: "legal" }] }

async function started(flow: Flow, extra: Parameters<typeof setup>[1] = {}, people?: readonly object[]) {
  const app = setup({ review: flow }, extra)
  if (people) {
    app.given.groups.legal = people as never
  }
  const view = await app.api.start(record, app.as("dana"))
  return { ...app, stepId: stepOf(view), runId: view.run?.id ?? "" }
}

describe("a response's `data`", () => {
  it("is the same for a route's condition before and after it's saved", async () => {
    const seen: unknown[] = []
    let isDown = true
    const { api, app, as, stepId } = await started(
      flowOf({ ...legal, on: { reject: [{ to: "client", when: "manyIssues" }, "rejected"] } }, client),
      {
        conditions: {
          manyIssues: ({ response }) => {
            seen.push(response?.data)
            if (isDown) {
              throw new Error("Down.")
            }
            return true
          }
        }
      }
    )
    await api.respond({ decision: "reject", stepId, data: { at: new Date("2026-03-01T00:00:00.000Z") } }, as("lea"))
    isDown = false
    await app.db.updateMany({ model: eventModel, where: [], update: { availableAt: new Date("2000-01-01") } })
    await app.deliverEvents()
    expect(seen.length).toBeGreaterThan(1)
    for (const data of seen) {
      expect(data).toStrictEqual({ at: "2026-03-01T00:00:00.000Z" })
    }
  })
})

describe("approving", () => {
  it("opens the next step in the same call, and records who said what", async () => {
    const { api, as, stepId, events } = await started(flowOf(both, client))
    const first = await api.respond({ decision: "approve", stepId, note: "Fine by me." }, as("lea"))
    expect(first.run?.step).toMatchObject({ key: "legal", waitingOn: { people: [{ userId: "lou" }] } })
    expect(first.viewer).toMatchObject({ canRespond: false, response: { decision: "approve", note: "Fine by me." } })
    const second = await api.respond({ decision: "approve", stepId }, as("lou"))
    expect(pathOf(second)).toBe("legal approved > client open > running")
    expect(events("response.recorded")).toMatchObject([
      { author: { userId: "lea" }, data: { response: { person: { userId: "lea" }, decision: "approve" } } },
      { author: { userId: "lou" }, data: { response: { person: { userId: "lou" } } } }
    ])
    expect(events("step.ended")).toMatchObject([{ data: { step: { key: "legal", state: "approved" }, to: "client" } }])
  })

  it("ends the run after the last step, with the response that led there", async () => {
    const { api, as, stepId, events } = await started(flowOf(legal))
    const { run, viewer } = await api.respond({ decision: "approve", stepId }, as("lea"))
    expect(run).toMatchObject({ state: "approved", step: null, blocked: false })
    expect(viewer).toMatchObject({ canStart: true, canRespond: false })
    expect(events("run.approved")).toMatchObject([
      { data: { run: { state: "approved" }, step: { key: "legal" }, response: { person: { userId: "lea" } } } }
    ])
  })

  it("takes the same answer twice, even once the step has ended, and refuses a different one", async () => {
    const { api, as, stepId, events, app } = await started(flowOf(legal, client))
    await api.respond({ decision: "approve", stepId }, as("lea"))
    const again = await api.respond({ decision: "approve", stepId }, as("lea"))
    expect(again.run?.step?.key).toBe("client")
    expect(events("response.recorded")).toHaveLength(1)
    expect(await app.db.count({ model: "workflows.response" })).toBe(1)
    expect(await refusal(api.respond({ decision: "reject", stepId }, as("lea")))).toMatchObject({ code: "CLOSED" })
  })

  it("refuses a different answer until the first is taken back", async () => {
    const { api, as, stepId } = await started(flowOf(both))
    await api.respond({ decision: "approve", stepId, note: "Fine." }, as("lea"))
    for (const other of [
      { decision: "reject" },
      { decision: "approve" },
      { decision: "approve", note: "Very fine." }
    ] as const) {
      expect(await refusal(api.respond({ stepId, ...other }, as("lea")))).toEqual({
        code: "CONFLICT",
        message: "You've already responded. Take that back first."
      })
    }
    await api.retract({ stepId }, as("lea"))
    expect((await api.respond({ decision: "reject", stepId }, as("lea"))).run?.state).toBe("rejected")
  })

  it("can't approve a step that has opened again since the page was shown", async () => {
    const { api, as, stepId } = await started(flowOf(legal, { ...client, on: { changes: "legal" } }))
    const next = await api.respond({ decision: "approve", stepId }, as("lea"))
    const back = await api.respond({ decision: "changes", stepId: stepOf(next) }, as("lou"))
    expect(back.run?.step?.key).toBe("legal")
    expect(stepOf(back)).not.toBe(stepId)
    expect(await refusal(api.respond({ decision: "approve", stepId }, as("lou")))).toMatchObject({ code: "CLOSED" })
    expect(pathOf(await api.getLatest(record, as("dana")))).toBe(
      "legal approved > client changesRequested > legal open > running"
    )
  })

  it("keeps both answers when two people approve at the same moment, and moves on once", async () => {
    const { api, as, stepId, app, events } = await started(flowOf(both, client))
    await Promise.all([
      api.respond({ decision: "approve", stepId }, as("lea")),
      api.respond({ decision: "approve", stepId }, as("lou"))
    ])
    expect(pathOf(await api.getLatest(record, as("dana")))).toBe("legal approved > client open > running")
    expect(await app.db.count({ model: "workflows.response" })).toBe(2)
    expect(events("step.opened")).toHaveLength(2)
    expect(events("response.recorded")).toHaveLength(2)
  })

  it("leaves one state and one history after an approval, a rejection and a cancel at the same moment", async () => {
    const { api, as, stepId, runId, app } = await started(flowOf(legal))
    const calls = await Promise.allSettled([
      api.respond({ decision: "approve", stepId }, as("lea")),
      api.respond({ decision: "reject", stepId }, as("lou")),
      api.cancel({ runId }, as("dana"))
    ])
    expect(calls.filter(({ status }) => status === "fulfilled")).toHaveLength(1)
    const rows = await app.db.findMany<{ type: string; number: number }>({
      model: "workflows.log",
      sortBy: { field: "number", direction: "asc" }
    })
    expect(rows.map(({ number }) => number)).toEqual(rows.map((_, index) => index + 1))
    expect(rows.filter(({ type }) => /^run\.(approved|rejected|cancelled)$/.test(type))).toHaveLength(1)
  })
})

describe("sending the same response again", () => {
  const said = { decision: "changes", note: "Bigger logo.", data: { page: 2, area: "header" } } as const
  const same = [
    ["the very same", {}],
    ["its data in another order", { data: { area: "header", page: 2 } }],
    ["spaces around its note", { note: " Bigger logo. " }]
  ] as const
  const different = [
    ["another decision", { decision: "reject" }],
    ["another note", { note: "Smaller logo." }],
    ["no note", { note: undefined }],
    ["other data", { data: { page: 3, area: "header" } }]
  ] as const

  it.each(same)("changes nothing with %s, while the step is open and after", async (_what, change) => {
    const open = await started(flowOf(both))
    const first = await open.api.respond({ ...said, decision: "approve", stepId: open.stepId }, open.as("lea"))
    const again = await open.api.respond(
      { ...said, decision: "approve", stepId: open.stepId, ...change },
      open.as("lea")
    )
    expect(again).toEqual(first)

    const ended = await started(flowOf(legal))
    const back = await ended.api.respond({ ...said, stepId: ended.stepId }, ended.as("lea"))
    expect(back.run.step?.key).toBe("starter")
    expect(await ended.api.respond({ ...said, stepId: ended.stepId, ...change }, ended.as("lea"))).toEqual(back)
    expect(ended.events("response.recorded")).toHaveLength(1)
  })

  it.each(different)("is refused with %s, and says whether the step has ended", async (_what, change) => {
    const open = await started(flowOf(both))
    await open.api.respond({ ...said, decision: "approve", stepId: open.stepId }, open.as("lea"))
    const now = open.api.respond({ ...said, decision: "approve", stepId: open.stepId, ...change }, open.as("lea"))
    expect(await refusal(now)).toMatchObject({ code: "CONFLICT" })

    const ended = await started(flowOf(legal))
    await ended.api.respond({ ...said, stepId: ended.stepId }, ended.as("lea"))
    const late = ended.api.respond({ ...said, stepId: ended.stepId, ...change }, ended.as("lea"))
    expect(await refusal(late)).toMatchObject({ code: "CLOSED" })
  })

  it("is known by what was sent, whatever a hook made of it, and asks the hook once", async () => {
    let calls = 0
    const { api, as, stepId } = await started(flowOf(both, client), {
      hooks: {
        before: {
          approve: ({ input }) => {
            calls += 1
            return { ...input, note: `${input.note} (${calls})` }
          }
        }
      }
    })
    const approve = { decision: "approve", stepId, note: "Fine." } as const
    await api.respond(approve, as("lea"))
    expect((await api.respond(approve, as("lea"))).viewer.response?.note).toBe("Fine. (1)")
    await api.respond({ decision: "approve", stepId }, as("lou"))
    await api.respond(approve, as("lea"))
    expect(calls).toBe(2)
    // What the hook saved isn't what they sent.
    const saved = { ...approve, note: "Fine. (1)" }
    expect(await refusal(api.respond(saved, as("lea")))).toMatchObject({ code: "CLOSED" })
  })

  it("is saved once when both arrive at the same moment", async () => {
    const { api, as, stepId, app } = await started(flowOf(both))
    const approve = async () => api.respond({ decision: "approve", stepId, note: "Fine." }, as("lea"))
    const [first, second] = await Promise.all([approve(), approve()])
    expect(first).toEqual(second)
    expect(await app.db.count({ model: "workflows.response" })).toBe(1)
  })

  it("counts again once the first was taken back", async () => {
    const { api, as, stepId, events } = await started(flowOf(both))
    await api.respond({ decision: "approve", stepId }, as("lea"))
    await api.retract({ stepId }, as("lea"))
    const { viewer } = await api.respond({ decision: "approve", stepId }, as("lea"))
    expect(viewer.response).toMatchObject({ decision: "approve" })
    expect(events("response.recorded")).toHaveLength(2)
  })

  it("never shows anyone what it's compared with", async () => {
    const { api, as, stepId, runId, app, delivered } = await started(flowOf(both))
    const view = await api.respond({ decision: "approve", stepId, note: "Fine." }, as("lea"))
    const rows = await app.db.findMany<ResponseRow>({ model: "workflows.response" })
    const hash = rows[0]?.sentHash
    expect(hash).toEqual(expect.any(String))
    const { entries } = await api.history({ runId })
    expect(JSON.stringify([view, await api.get({ runId }), entries, delivered])).not.toContain(hash)
  })
})

describe("who can respond", () => {
  it("refuses people it didn't ask, and says nothing to people who can't see the record", async () => {
    const { api, as, stepId, send } = await started(flowOf(legal, client))
    expect(await refusal(api.respond({ decision: "approve", stepId }, as("mia")))).toEqual({
      code: "FORBIDDEN",
      message: "This step isn't waiting on you."
    })
    expect(await refusal(api.respond({ decision: "approve", stepId }, as("gus")))).toMatchObject({ code: "NOT_FOUND" })
    expect(await refusal(api.respond({ decision: "approve", stepId: "missing" }, as("lea")))).toMatchObject({
      code: "NOT_FOUND"
    })
    expect((await send(`PUT /steps/${stepId}/responses/me`, { decision: "approve" })).status).toBe(401)
    await api.respond({ decision: "approve", stepId }, as("lea"))
    expect(await refusal(api.respond({ decision: "approve", stepId }, as("gus")))).toMatchObject({ code: "NOT_FOUND" })
    expect(await refusal(api.respond({ decision: "approve", stepId }, as("mia")))).toMatchObject({ code: "FORBIDDEN" })
  })

  it("asks everyone with a role in the run's organization, and nobody with it elsewhere", async () => {
    const roles = flowOf({ key: "publish", requires: [{ role: "account-manager" }] })
    const { api, as, stepId } = await started(roles, {
      subjects: { design: { flows: ["review"], canStart: () => true } }
    })
    expect(await refusal(api.respond({ decision: "approve", stepId }, as("gus")))).toMatchObject({ code: "NOT_FOUND" })
    expect((await api.getLatest(record, as("mia"))).viewer.canRespond).toBe(true)
    expect((await api.respond({ decision: "approve", stepId }, as("max"))).run?.state).toBe("approved")
  })

  it("never lets someone approve their own run, whether signed in or by their address", async () => {
    const own = [{ userId: "dana" }, { name: "Dana", email: "dana@acme.test" }, { userId: "lea" }]
    const { api, as, stepId } = await started(flowOf(legal), {}, own)
    expect(await refusal(api.respond({ decision: "approve", stepId }, as("dana")))).toMatchObject({ code: "FORBIDDEN" })
    const asGuest = { author: named({ name: "Dana", email: "Dana@acme.test" }) }
    expect(await refusal(api.respond({ decision: "approve", stepId }, asGuest))).toMatchObject({ code: "FORBIDDEN" })
    const link: Link = { ...linkFor("acme-site"), person: { name: "Dana", id: "p-1", email: "dana@acme.test" } }
    const { viewer } = await api.getLatest(record, { request: visit([link]) })
    expect(viewer.canRespond).toBe(false)
  })

  it("lets someone approve their own at a step with `selfApproval`", async () => {
    const own = flowOf({ ...legal, selfApproval: true })
    const { api, as, stepId } = await started(own, {}, [{ userId: "dana" }])
    expect((await api.respond({ decision: "approve", stepId }, as("dana"))).run?.state).toBe("approved")
  })

  it("keeps someone from responding at two steps of a `separate` flow, as a user or as their address", async () => {
    const separate: Flow = {
      ...flowOf(legal, { key: "again", requires: [{ group: "legal" }, { group: "finance" }] }),
      separate: true
    }
    const people = [{ userId: "lea" }, { name: "Lea", email: "lea@acme.test" }, { userId: "lou" }]
    const { api, as, stepId } = await started(separate, {}, people)
    const next = await api.respond({ decision: "approve", stepId }, as("lea"))
    expect(next.run?.step?.waitingOn?.people.map(({ userId }) => userId)).toEqual(["lou", "max", "mia"])
    expect(await refusal(api.respond({ decision: "approve", stepId: stepOf(next) }, as("lea")))).toMatchObject({
      code: "FORBIDDEN"
    })
    const address = { author: named({ name: "Lea", email: "lea@acme.test" }) }
    expect(await refusal(api.respond({ decision: "approve", stepId: stepOf(next) }, address))).toMatchObject({
      code: "FORBIDDEN"
    })
  })

  it("lets server code respond for someone, and makes it say who", async () => {
    const { api, stepId } = await started(flowOf(legal), {}, [sam])
    expect(await refusal(api.respond({ decision: "approve", stepId }))).toMatchObject({ code: "INVALID_INPUT" })
    const job = { author: { type: "system" as const, name: "Sync" } }
    expect(await refusal(api.respond({ decision: "approve", stepId }, job))).toMatchObject({ code: "INVALID_INPUT" })
    const { run } = await api.respond({ decision: "approve", stepId }, { author: named(sam) })
    expect(run?.steps[0]?.responses).toMatchObject([{ person: { name: "Sam Client", email: "sam@client.test" } }])
  })
})

describe("someone with a link", () => {
  const link = linkFor("acme-site")
  const shownTo = async (app: Awaited<ReturnType<typeof started>>, ...links: Link[]) => {
    const { viewer } = await app.api.getLatest(record, app.from(...links))
    return viewer
  }

  it("responds as the person it was made for, without the page ever holding their address", async () => {
    const app = await started(flowOf(legal, client), {}, [sam])
    const viewer = await shownTo(app, link)
    expect(viewer).toMatchObject({ canRespond: true, author: { type: "external", name: "Sam Client" } })
    expect(JSON.stringify(await app.api.getLatest(record, app.from(link)))).not.toContain("client.test")
    const author = viewer.author ?? undefined
    const { run } = await app.api.respond({ decision: "approve", stepId: app.stepId, author }, app.from(link))
    expect(run?.steps[0]).toMatchObject({ key: "legal", state: "approved", responses: [{ decision: "approve" }] })
    expect(app.events("response.recorded")).toMatchObject([
      {
        actor: null,
        author: { type: "external", name: "Sam Client", id: "sam@client.test" },
        data: { response: { person: { userId: null, email: "sam@client.test" } } }
      }
    ])
  })

  it("can't respond through a link the app didn't mark, or one for anyone", async () => {
    const app = await started(flowOf(legal), {}, [sam])
    const { stepId, api, from } = app
    const plain = linkFor("acme-site", { canApprove: false })
    const viewer = await shownTo(app, plain)
    expect(viewer.canRespond).toBe(false)
    const input = { decision: "approve" as const, stepId, author: viewer.author ?? undefined }
    expect(await refusal(api.respond(input, from(plain)))).toMatchObject({ code: "FORBIDDEN" })
    const anyone: Link = { ...link, person: null }
    expect((await shownTo(app, anyone)).author).toBeNull()
    expect(await refusal(api.respond(input, from(anyone)))).toMatchObject({ code: "UNAUTHENTICATED" })
    expect(await refusal(api.respond(input, from(linkFor("acme-other"))))).toMatchObject({ code: "UNAUTHENTICATED" })
  })

  it("can't respond through any link by default", async () => {
    const app = await started(flowOf(legal), { subjects: { design: { flows: ["review"], canStart: () => true } } }, [
      sam
    ])
    expect((await shownTo(app, link)).canRespond).toBe(false)
  })

  it("is still themselves when they're signed in", async () => {
    const app = await started(flowOf(legal), {}, [sam])
    const { stepId, api, identity } = app
    const request = visit([link], identity.headers("cleo"))
    expect((await api.getLatest(record, { request })).viewer).toMatchObject({
      author: { type: "user", userId: "cleo" },
      canRespond: false
    })
    expect(await refusal(api.respond({ decision: "approve", stepId }, { request }))).toMatchObject({
      code: "FORBIDDEN"
    })
    // Someone whose provider hasn't checked the address isn't its owner.
    expect(await refusal(api.respond({ decision: "approve", stepId }, app.as("eve")))).toMatchObject({
      code: "NOT_FOUND"
    })
  })

  it("is refused when the page showed someone else", async () => {
    const app = await started(flowOf(legal), {}, [sam, { name: "Kim", email: "kim@client.test" }])
    const { stepId, api, from, as } = app
    const asSam = (await shownTo(app, link)).author ?? undefined
    const kim: Link = { ...link, person: { name: "Kim", id: "kim@client.test", email: "kim@client.test" } }
    expect(await refusal(api.respond({ decision: "approve", stepId, author: asSam }, from(link, kim)))).toMatchObject({
      code: "CONFLICT"
    })
    expect(await refusal(api.respond({ decision: "approve", stepId }, from(link)))).toMatchObject({
      code: "UNAUTHENTICATED"
    })
    const signedOut = { decision: "approve" as const, stepId, author: { type: "user" as const, userId: "lea" } }
    expect(await refusal(api.respond(signedOut, from(link)))).toEqual({
      code: "UNAUTHENTICATED",
      message: "You've been signed out. Sign in to respond."
    })
    expect(await refusal(api.respond(signedOut, as("cleo")))).toMatchObject({ code: "CONFLICT" })
  })

  it("is the same person as the user whose verified address it was made for", async () => {
    const cleo = { name: "Cleo", email: "cleo@client.test" }
    const { api, as, stepId } = await started(flowOf(legal), {}, [cleo])
    // Being asked lets her see a record she couldn't otherwise.
    expect((await api.getLatest(record, as("cleo"))).viewer.canRespond).toBe(true)
    await api.respond({ decision: "approve", stepId }, as("cleo"))
    const again = await api.respond({ decision: "approve", stepId }, { author: named(cleo) })
    expect(again.run?.steps[0]?.responses).toHaveLength(1)
  })
})

describe("rejecting, asking for changes and abstaining", () => {
  it("ends the run at once when nobody votes", async () => {
    const { api, as, stepId, events } = await started(flowOf(both, client))
    expect(pathOf(await api.respond({ decision: "reject", stepId, note: "No." }, as("lea")))).toBe(
      "legal rejected > rejected"
    )
    expect(events("run.rejected")).toMatchObject([{ data: { response: { note: "No." } } }])
    expect(await refusal(api.respond({ decision: "approve", stepId }, as("lou")))).toMatchObject({ code: "CLOSED" })
  })

  it("sends the run back to whoever started it, and on again once they approve", async () => {
    const { api, as, stepId } = await started(flowOf(legal))
    const back = await api.respond({ decision: "changes", stepId, note: "Bigger logo." }, as("lea"))
    expect(back.run?.step).toMatchObject({ key: "starter", name: "Changes requested" })
    const again = await api.respond({ decision: "approve", stepId: stepOf(back) }, as("dana"))
    expect(pathOf(again)).toBe("legal changesRequested > starter approved > legal open > running")
  })

  it("blocks a step whose people all abstain, until one takes it back", async () => {
    const { api, as, stepId, events } = await started(flowOf({ ...legal, deadline: { dueAfter: 3600 } }))
    await api.respond({ decision: "abstain", stepId }, as("lea"))
    const stuck = await api.respond({ decision: "abstain", stepId }, as("lou"))
    expect(stuck.run).toMatchObject({ state: "running", blocked: true, step: { state: "open", dueAt: null } })
    expect(events("run.blocked")).toMatchObject([{ data: { blockedBy: { requirements: ["legal"] } } }])
    const { run } = await api.retract({ stepId }, as("lou"))
    expect(run).toMatchObject({ blocked: false, step: { dueAt: expect.any(Date) } })
    expect(events("run.unblocked")).toMatchObject([{ data: { step: { dueAt: run?.step?.dueAt?.toISOString() } } }])
    expect((await api.respond({ decision: "approve", stepId }, as("lou"))).run?.state).toBe("approved")
  })

  it("lets voters vote, and not ask for changes", async () => {
    const vote = flowOf({ key: "legal", requires: [{ group: "legal", vote: true }] })
    const { api, as, stepId } = await started(vote, {}, [{ userId: "lea" }, { userId: "lou" }, { userId: "max" }])
    expect(await refusal(api.respond({ decision: "changes", stepId }, as("lea")))).toMatchObject({ code: "FORBIDDEN" })
    await api.respond({ decision: "reject", stepId }, as("lea"))
    await api.respond({ decision: "approve", stepId }, as("lou"))
    const { run } = await api.respond({ decision: "approve", stepId }, as("max"))
    expect(run).toMatchObject({ state: "approved" })
    expect(run?.steps[0]?.votes).toEqual([{ requirement: "legal", approved: 2, rejected: 1, abstained: 0 }])
  })
})

describe("taking a response back", () => {
  it("asks them again, and changes nothing when there's nothing to take back", async () => {
    const { api, as, stepId, events } = await started(flowOf(both))
    await api.respond({ decision: "approve", stepId }, as("lea"))
    const { run, viewer } = await api.retract({ stepId }, as("lea"))
    expect(viewer).toMatchObject({ canRespond: true, response: null })
    expect(run?.step?.waitingOn?.people).toHaveLength(2)
    expect(events("response.retracted")).toMatchObject([{ data: { response: { person: { userId: "lea" } } } }])
    await api.retract({ stepId }, as("lea"))
    expect(events("response.retracted")).toHaveLength(1)
    expect(await refusal(api.retract({ stepId }, as("mia")))).toMatchObject({ code: "FORBIDDEN" })
  })

  it("works for someone who has lost the role that asked them, and can't see the record any more", async () => {
    const role = { key: "legal", requires: [{ role: "account-manager", count: 2 }] }
    const { api, as, stepId, runId, identity, events } = await started(flowOf(role))
    await api.respond({ decision: "approve", stepId }, as("mia"))
    const moved = { actor: { ...identity.actor("mia"), orgId: "globex", roles: [] } }
    const { run, viewer } = await api.retract({ stepId }, moved)
    expect(run).toMatchObject({ id: runId, state: "running", data: null, starter: null, step: null, steps: [] })
    expect(viewer).toMatchObject({ canRespond: false, response: null })
    expect(events("response.retracted")).toHaveLength(1)
    expect(await refusal(api.get({ runId }, moved))).toMatchObject({ code: "NOT_FOUND" })
  })

  it("is refused once the step is decided", async () => {
    const { api, as, stepId } = await started(flowOf(legal, client))
    await api.respond({ decision: "approve", stepId }, as("lea"))
    expect(await refusal(api.retract({ stepId }, as("lea")))).toMatchObject({ code: "CLOSED" })
  })
})

describe("a deadline", () => {
  const start = new Date("2026-03-01T09:00:00.000Z")
  const later = (hours: number) => new Date(start.getTime() + hours * 3600_000)
  const due = { dueAfter: 24 * 3600 }

  async function opened(step: Flow["steps"][number]) {
    const app = setup({ review: flowOf(step) })
    const view = await app.api.start(record, { ...app.as("dana"), createdAt: start })
    const at = (userId: UserId, hours: number) => ({ ...app.as(userId), createdAt: later(hours) })
    return { ...app, stepId: stepOf(view), at, dueAt: view.run?.step?.dueAt }
  }

  it("refuses a response after one that ends the step, before the app has delivered it", async () => {
    const { api, stepId, at, dueAt } = await opened({ ...legal, deadline: due, on: { overdue: "rejected" } })
    expect(dueAt).toEqual(later(24))
    expect((await api.getLatest(record, at("lea", 23))).viewer.canRespond).toBe(true)
    expect((await api.getLatest(record, at("lea", 24))).viewer.canRespond).toBe(false)
    expect(await refusal(api.respond({ decision: "approve", stepId }, at("lea", 24)))).toMatchObject({ code: "CLOSED" })
  })

  it("still takes one after a deadline that leaves the step open", async () => {
    const { api, stepId, at } = await opened({ ...legal, deadline: due })
    expect((await api.respond({ decision: "approve", stepId }, at("lea", 100))).run?.state).toBe("approved")
  })
})

describe("hooks", () => {
  it("run once for each response, after the caller is known to be asked", async () => {
    const calls: { input: unknown; step: string | undefined; author: unknown }[] = []
    const { api, as, stepId } = await started(flowOf(both), {
      hooks: {
        before: {
          approve: ({ input, step, author }) => {
            calls.push({ input, step: step?.key, author })
            return { ...input, note: `${input.note} Checked.` }
          },
          reject: ({ input }) => {
            if (!input.note?.trim()) {
              throw new WorkflowsError("INVALID_INPUT", "Say why you're rejecting this.")
            }
            return input
          }
        }
      }
    })
    await refusal(api.respond({ decision: "approve", stepId, note: "Hi." }, as("mia")))
    expect(calls).toEqual([])
    const { viewer } = await api.respond({ decision: "approve", stepId, note: "Fine." }, as("lea"))
    expect(viewer.response?.note).toBe("Fine. Checked.")
    expect(calls).toEqual([
      { input: { stepId, note: "Fine." }, step: "legal", author: { type: "user", userId: "lea" } }
    ])
    expect(await refusal(api.respond({ decision: "reject", stepId }, as("lou")))).toEqual({
      code: "INVALID_INPUT",
      message: "Say why you're rejecting this."
    })
  })
})

describe("what someone can send with a response", () => {
  it("is at most 4 KB of data, kept with it", async () => {
    const { api, as, stepId } = await started(flowOf(legal))
    expect(
      await refusal(api.respond({ decision: "approve", stepId, data: { form: "x".repeat(5000) } }, as("lea")))
    ).toEqual({
      code: "INVALID_INPUT",
      message: "A response's `data` must be at most 4 KB."
    })
    const { viewer } = await api.respond({ decision: "approve", stepId, data: { form: "signed" } }, as("lea"))
    expect(viewer.response).toBeNull()
    expect((await api.getLatest(record, as("ada"))).run?.steps[0]?.responses[0]?.data).toEqual({ form: "signed" })
  })
})

describe("approveMany", () => {
  it("goes on after the app's own code fails for one step, and reports why", async () => {
    const down = new Error("The rules are down.")
    const { api, as, errors } = setup(
      { review: flowOf(both) },
      {
        canSeeStep: ({ run, actor }) => {
          if (run.spot === "1" && actor?.userId === "lea") {
            throw down
          }
          return undefined
        }
      }
    )
    const stepIds: string[] = []
    for (const spot of ["1", "2"]) {
      stepIds.push(stepOf(await api.start({ ...record, spot }, as("dana"))))
    }
    const { results } = await api.approveMany({ stepIds }, as("lea"))
    expect(results).toMatchObject([
      { stepId: stepIds[0], ok: false, error: { code: "INTERNAL_ERROR" } },
      { stepId: stepIds[1], ok: true }
    ])
    expect(errors).toEqual([down])
  })

  it("approves what it can, and says why it couldn't approve the rest", async () => {
    const { api, as } = setup({ review: flowOf(legal) })
    const ids: string[] = []
    for (const spot of ["1", "2", "3"]) {
      ids.push(stepOf(await api.start({ ...record, spot }, as("dana"))))
    }
    const [first = "", second = "", third = ""] = ids
    await api.respond({ decision: "reject", stepId: second }, as("lou"))
    const { results } = await api.approveMany({ stepIds: [first, second, third, first], note: "All good." }, as("lea"))
    expect(results).toMatchObject([
      { stepId: first, ok: true, run: { state: "approved" } },
      { stepId: second, ok: false, error: { code: "CLOSED" } },
      { stepId: third, ok: true, run: { state: "approved" } }
    ])
  })
})
