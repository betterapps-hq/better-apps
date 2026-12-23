import { eventModel } from "better-apps"
import { describe, expect, it } from "vite-plus/test"
import { linkFor, named, pathOf, refusal, sam, setup, stepOf, visit, type Link, type UserId } from "../test/app.js"
import { WorkflowsError, type Flow } from "./index.js"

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
    await api.reject({ stepId, data: { at: new Date("2026-03-01T00:00:00.000Z") } }, as("lea"))
    isDown = false
    await app.db.updateMany({ model: eventModel, where: [], update: { availableAt: new Date(0) } })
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
    const first = await api.approve({ stepId, note: "Fine by me." }, as("lea"))
    expect(first.run?.step).toMatchObject({ key: "legal", waitingOn: { people: [{ userId: "lou" }] } })
    expect(first.viewer).toMatchObject({ canRespond: false, response: { decision: "approve", note: "Fine by me." } })
    const second = await api.approve({ stepId }, as("lou"))
    expect(pathOf(second)).toBe("legal approved > client open > running")
    expect(events("response.recorded")).toMatchObject([
      { author: { userId: "lea" }, data: { response: { person: { userId: "lea" }, decision: "approve" } } },
      { author: { userId: "lou" }, data: { response: { person: { userId: "lou" } } } }
    ])
    expect(events("step.ended")).toMatchObject([{ data: { step: { key: "legal", state: "approved" }, to: "client" } }])
  })

  it("ends the run after the last step, with the response that led there", async () => {
    const { api, as, stepId, events } = await started(flowOf(legal))
    const { run, viewer } = await api.approve({ stepId }, as("lea"))
    expect(run).toMatchObject({ state: "approved", step: null, blocked: false })
    expect(viewer).toMatchObject({ canStart: true, canRespond: false })
    expect(events("run.approved")).toMatchObject([
      { data: { run: { state: "approved" }, step: { key: "legal" }, response: { person: { userId: "lea" } } } }
    ])
  })

  it("takes the same answer twice, even once the step has ended, and refuses a different one", async () => {
    const { api, as, stepId, events, app } = await started(flowOf(legal, client))
    await api.approve({ stepId }, as("lea"))
    const again = await api.approve({ stepId }, as("lea"))
    expect(again.run?.step?.key).toBe("client")
    expect(events("response.recorded")).toHaveLength(1)
    expect(await app.db.count({ model: "workflowResponse" })).toBe(1)
    expect(await refusal(api.reject({ stepId }, as("lea")))).toMatchObject({ code: "CONFLICT" })
  })

  it("refuses a different answer until the first is taken back", async () => {
    const { api, as, stepId } = await started(flowOf(both))
    await api.approve({ stepId }, as("lea"))
    expect(await refusal(api.reject({ stepId }, as("lea")))).toEqual({
      code: "CONFLICT",
      message: "You've already responded. Take that back first."
    })
    await api.retract({ stepId }, as("lea"))
    expect((await api.reject({ stepId }, as("lea"))).run?.state).toBe("rejected")
  })

  it("can't approve a step that has opened again since the page was shown", async () => {
    const { api, as, stepId } = await started(flowOf(legal, { ...client, on: { changes: "legal" } }))
    const next = await api.approve({ stepId }, as("lea"))
    const back = await api.requestChanges({ stepId: stepOf(next) }, as("lou"))
    expect(back.run?.step?.key).toBe("legal")
    expect(stepOf(back)).not.toBe(stepId)
    expect(await refusal(api.approve({ stepId }, as("lou")))).toMatchObject({ code: "CONFLICT" })
    expect(pathOf(await api.get(record, as("dana")))).toBe(
      "legal approved > client changesRequested > legal open > running"
    )
  })

  it("keeps both answers when two people approve at the same moment, and moves on once", async () => {
    const { api, as, stepId, app, events } = await started(flowOf(both, client))
    await Promise.all([api.approve({ stepId }, as("lea")), api.approve({ stepId }, as("lou"))])
    expect(pathOf(await api.get(record, as("dana")))).toBe("legal approved > client open > running")
    expect(await app.db.count({ model: "workflowResponse" })).toBe(2)
    expect(events("step.opened")).toHaveLength(2)
    expect(events("response.recorded")).toHaveLength(2)
  })

  it("leaves one state and one history after an approval, a rejection and a cancel at the same moment", async () => {
    const { api, as, stepId, runId, app } = await started(flowOf(legal))
    const calls = await Promise.allSettled([
      api.approve({ stepId }, as("lea")),
      api.reject({ stepId }, as("lou")),
      api.cancel({ id: runId }, as("dana"))
    ])
    expect(calls.filter(({ status }) => status === "fulfilled")).toHaveLength(1)
    const rows = await app.db.findMany<{ type: string; number: number }>({
      model: "workflowLog",
      sortBy: { field: "number", direction: "asc" }
    })
    expect(rows.map(({ number }) => number)).toEqual(rows.map((_, index) => index + 1))
    expect(rows.filter(({ type }) => /^run\.(approved|rejected|cancelled)$/.test(type))).toHaveLength(1)
  })
})

describe("who can respond", () => {
  it("refuses people it didn't ask, and says nothing to people who can't see the record", async () => {
    const { api, as, stepId, post } = await started(flowOf(legal, client))
    expect(await refusal(api.approve({ stepId }, as("mia")))).toEqual({
      code: "FORBIDDEN",
      message: "This step isn't waiting on you."
    })
    expect(await refusal(api.approve({ stepId }, as("gus")))).toMatchObject({ code: "NOT_FOUND" })
    expect(await refusal(api.approve({ stepId: "missing" }, as("lea")))).toMatchObject({ code: "NOT_FOUND" })
    expect((await post("approve", { stepId })).status).toBe(401)
    await api.approve({ stepId }, as("lea"))
    expect(await refusal(api.approve({ stepId }, as("gus")))).toMatchObject({ code: "NOT_FOUND" })
    expect(await refusal(api.approve({ stepId }, as("mia")))).toMatchObject({ code: "FORBIDDEN" })
  })

  it("asks everyone with a role in the run's organization, and nobody with it elsewhere", async () => {
    const roles = flowOf({ key: "publish", requires: [{ role: "account-manager" }] })
    const { api, as, stepId } = await started(roles, {
      subjects: { design: { flows: ["review"], canStart: () => true } }
    })
    expect(await refusal(api.approve({ stepId }, as("gus")))).toMatchObject({ code: "NOT_FOUND" })
    expect((await api.get(record, as("mia"))).viewer.canRespond).toBe(true)
    expect((await api.approve({ stepId }, as("max"))).run?.state).toBe("approved")
  })

  it("never lets someone approve their own run, whether signed in or by their address", async () => {
    const own = [{ userId: "dana" }, { name: "Dana", email: "dana@acme.test" }, { userId: "lea" }]
    const { api, as, stepId } = await started(flowOf(legal), {}, own)
    expect(await refusal(api.approve({ stepId }, as("dana")))).toMatchObject({ code: "FORBIDDEN" })
    const asGuest = { author: named({ name: "Dana", email: "Dana@acme.test" }) }
    expect(await refusal(api.approve({ stepId }, asGuest))).toMatchObject({ code: "FORBIDDEN" })
    const link: Link = { ...linkFor("acme-site"), person: { name: "Dana", id: "p-1", email: "dana@acme.test" } }
    const { viewer } = await api.get(record, { request: visit([link]) })
    expect(viewer.canRespond).toBe(false)
  })

  it("lets someone approve their own at a step with `selfApproval`", async () => {
    const own = flowOf({ ...legal, selfApproval: true })
    const { api, as, stepId } = await started(own, {}, [{ userId: "dana" }])
    expect((await api.approve({ stepId }, as("dana"))).run?.state).toBe("approved")
  })

  it("keeps someone from responding at two steps of a `separate` flow, as a user or as their address", async () => {
    const separate: Flow = {
      ...flowOf(legal, { key: "again", requires: [{ group: "legal" }, { group: "finance" }] }),
      separate: true
    }
    const people = [{ userId: "lea" }, { name: "Lea", email: "lea@acme.test" }, { userId: "lou" }]
    const { api, as, stepId } = await started(separate, {}, people)
    const next = await api.approve({ stepId }, as("lea"))
    expect(next.run?.step?.waitingOn?.people.map(({ userId }) => userId)).toEqual(["lou", "mia", "max"])
    expect(await refusal(api.approve({ stepId: stepOf(next) }, as("lea")))).toMatchObject({ code: "FORBIDDEN" })
    const address = { author: named({ name: "Lea", email: "lea@acme.test" }) }
    expect(await refusal(api.approve({ stepId: stepOf(next) }, address))).toMatchObject({ code: "FORBIDDEN" })
  })

  it("lets server code respond for someone, and makes it say who", async () => {
    const { api, stepId } = await started(flowOf(legal), {}, [sam])
    expect(await refusal(api.approve({ stepId }))).toMatchObject({ code: "INVALID_INPUT" })
    const job = { author: { type: "system" as const, name: "Sync" } }
    expect(await refusal(api.approve({ stepId }, job))).toMatchObject({ code: "INVALID_INPUT" })
    const { run } = await api.approve({ stepId }, { author: named(sam) })
    expect(run?.steps[0]?.responses).toMatchObject([{ person: { name: "Sam Client", email: "sam@client.test" } }])
  })
})

describe("someone with a link", () => {
  const link = linkFor("acme-site")
  const shownTo = async (app: Awaited<ReturnType<typeof started>>, ...links: Link[]) => {
    const { viewer } = await app.api.get(record, app.from(...links))
    return viewer
  }

  it("responds as the person it was made for, without the page ever holding their address", async () => {
    const app = await started(flowOf(legal, client), {}, [sam])
    const viewer = await shownTo(app, link)
    expect(viewer).toMatchObject({ canRespond: true, author: { type: "external", name: "Sam Client" } })
    expect(JSON.stringify(await app.api.get(record, app.from(link)))).not.toContain("client.test")
    const { author } = viewer
    const shown = { type: "external" as const, id: author?.type === "external" ? (author.id ?? "") : "" }
    const { run } = await app.api.approve({ stepId: app.stepId, author: shown }, app.from(link))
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
    const id = viewer.author?.type === "external" ? (viewer.author.id ?? "") : ""
    const input = { stepId, author: { type: "external" as const, id } }
    expect(await refusal(api.approve(input, from(plain)))).toMatchObject({ code: "FORBIDDEN" })
    const anyone: Link = { ...link, person: null }
    expect((await shownTo(app, anyone)).author).toBeNull()
    expect(await refusal(api.approve(input, from(anyone)))).toMatchObject({ code: "UNAUTHENTICATED" })
    expect(await refusal(api.approve(input, from(linkFor("acme-other"))))).toMatchObject({ code: "UNAUTHENTICATED" })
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
    expect((await api.get(record, { request })).viewer).toMatchObject({
      author: { type: "user", userId: "cleo" },
      canRespond: false
    })
    expect(await refusal(api.approve({ stepId }, { request }))).toMatchObject({ code: "FORBIDDEN" })
    // Someone whose provider hasn't checked the address isn't its owner.
    expect(await refusal(api.approve({ stepId }, app.as("eve")))).toMatchObject({ code: "NOT_FOUND" })
  })

  it("is refused when the page showed someone else", async () => {
    const app = await started(flowOf(legal), {}, [sam, { name: "Kim", email: "kim@client.test" }])
    const { stepId, api, from, as } = app
    const { author } = await shownTo(app, link)
    const asSam = { type: "external" as const, id: author?.type === "external" ? (author.id ?? "") : "" }
    const kim: Link = { ...link, person: { name: "Kim", id: "kim@client.test", email: "kim@client.test" } }
    expect(await refusal(api.approve({ stepId, author: asSam }, from(link, kim)))).toMatchObject({ code: "CONFLICT" })
    expect(await refusal(api.approve({ stepId }, from(link)))).toMatchObject({ code: "UNAUTHENTICATED" })
    const signedOut = { stepId, author: { type: "user" as const, userId: "lea" } }
    expect(await refusal(api.approve(signedOut, from(link)))).toEqual({
      code: "UNAUTHENTICATED",
      message: "You've been signed out. Sign in to respond."
    })
    expect(await refusal(api.approve(signedOut, as("cleo")))).toMatchObject({ code: "CONFLICT" })
  })

  it("is the same person as the user whose verified address it was made for", async () => {
    const cleo = { name: "Cleo", email: "cleo@client.test" }
    const { api, as, stepId } = await started(flowOf(legal), {}, [cleo])
    // Being asked lets her see a record she couldn't otherwise.
    expect((await api.get(record, as("cleo"))).viewer.canRespond).toBe(true)
    await api.approve({ stepId }, as("cleo"))
    const again = await api.approve({ stepId }, { author: named(cleo) })
    expect(again.run?.steps[0]?.responses).toHaveLength(1)
  })
})

describe("rejecting, asking for changes and abstaining", () => {
  it("ends the run at once when nobody votes", async () => {
    const { api, as, stepId, events } = await started(flowOf(both, client))
    expect(pathOf(await api.reject({ stepId, note: "No." }, as("lea")))).toBe("legal rejected > rejected")
    expect(events("run.rejected")).toMatchObject([{ data: { response: { note: "No." } } }])
    expect(await refusal(api.approve({ stepId }, as("lou")))).toMatchObject({ code: "CONFLICT" })
  })

  it("sends the run back to whoever started it, and on again once they approve", async () => {
    const { api, as, stepId } = await started(flowOf(legal))
    const back = await api.requestChanges({ stepId, note: "Bigger logo." }, as("lea"))
    expect(back.run?.step).toMatchObject({ key: "starter", name: "Changes requested" })
    const again = await api.approve({ stepId: stepOf(back) }, as("dana"))
    expect(pathOf(again)).toBe("legal changesRequested > starter approved > legal open > running")
  })

  it("blocks a step whose people all abstain, until one takes it back", async () => {
    const { api, as, stepId, events } = await started(flowOf({ ...legal, deadline: { dueAfter: 3600 } }))
    await api.abstain({ stepId }, as("lea"))
    const stuck = await api.abstain({ stepId }, as("lou"))
    expect(stuck.run).toMatchObject({ state: "running", blocked: true, step: { state: "open", dueAt: null } })
    expect(events("run.blocked")).toMatchObject([{ data: { blockedBy: { requirements: ["legal"] } } }])
    const { run } = await api.retract({ stepId }, as("lou"))
    expect(run).toMatchObject({ blocked: false, step: { dueAt: expect.any(Date) } })
    expect((await api.approve({ stepId }, as("lou"))).run?.state).toBe("approved")
  })

  it("lets voters vote, and not ask for changes", async () => {
    const vote = flowOf({ key: "legal", requires: [{ group: "legal", vote: true }] })
    const { api, as, stepId } = await started(vote, {}, [{ userId: "lea" }, { userId: "lou" }, { userId: "max" }])
    expect(await refusal(api.requestChanges({ stepId }, as("lea")))).toMatchObject({ code: "FORBIDDEN" })
    await api.reject({ stepId }, as("lea"))
    await api.approve({ stepId }, as("lou"))
    const { run } = await api.approve({ stepId }, as("max"))
    expect(run).toMatchObject({ state: "approved" })
    expect(run?.steps[0]?.votes).toEqual([{ requirement: "legal", approved: 2, rejected: 1, abstained: 0 }])
  })
})

describe("taking a response back", () => {
  it("asks them again, and changes nothing when there's nothing to take back", async () => {
    const { api, as, stepId, events } = await started(flowOf(both))
    await api.approve({ stepId }, as("lea"))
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
    await api.approve({ stepId }, as("mia"))
    const moved = { actor: { ...identity.actor("mia"), orgId: "globex", roles: [] } }
    const { run, viewer } = await api.retract({ stepId }, moved)
    expect(run).toMatchObject({ id: runId, state: "running", data: null, starter: null, step: null, steps: [] })
    expect(viewer).toMatchObject({ canRespond: false, response: null })
    expect(events("response.retracted")).toHaveLength(1)
    expect(await refusal(api.get({ id: runId }, moved))).toMatchObject({ code: "NOT_FOUND" })
  })

  it("is refused once the step is decided", async () => {
    const { api, as, stepId } = await started(flowOf(legal, client))
    await api.approve({ stepId }, as("lea"))
    expect(await refusal(api.retract({ stepId }, as("lea")))).toMatchObject({ code: "CONFLICT" })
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
    expect((await api.get(record, at("lea", 23))).viewer.canRespond).toBe(true)
    expect((await api.get(record, at("lea", 24))).viewer.canRespond).toBe(false)
    expect(await refusal(api.approve({ stepId }, at("lea", 24)))).toMatchObject({ code: "CONFLICT" })
  })

  it("still takes one after a deadline that leaves the step open", async () => {
    const { api, stepId, at } = await opened({ ...legal, deadline: due })
    expect((await api.approve({ stepId }, at("lea", 100))).run?.state).toBe("approved")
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
    await refusal(api.approve({ stepId, note: "Hi." }, as("mia")))
    expect(calls).toEqual([])
    const { viewer } = await api.approve({ stepId, note: "Fine." }, as("lea"))
    expect(viewer.response?.note).toBe("Fine. Checked.")
    expect(calls).toEqual([
      { input: { stepId, note: "Fine." }, step: "legal", author: { type: "user", userId: "lea" } }
    ])
    expect(await refusal(api.reject({ stepId }, as("lou")))).toEqual({
      code: "INVALID_INPUT",
      message: "Say why you're rejecting this."
    })
  })
})

describe("what someone can send with a response", () => {
  it("is at most 4 KB of data, kept with it", async () => {
    const { api, as, stepId } = await started(flowOf(legal))
    expect(await refusal(api.approve({ stepId, data: { form: "x".repeat(5000) } }, as("lea")))).toEqual({
      code: "INVALID_INPUT",
      message: "A response's `data` must be at most 4 KB."
    })
    const { viewer } = await api.approve({ stepId, data: { form: "signed" } }, as("lea"))
    expect(viewer.response).toBeNull()
    expect((await api.get(record, as("ada"))).run?.steps[0]?.responses[0]?.data).toEqual({ form: "signed" })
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
    await api.reject({ stepId: second }, as("lou"))
    const { results } = await api.approveMany({ stepIds: [first, second, third, first], note: "All good." }, as("lea"))
    expect(results).toMatchObject([
      { stepId: first, ok: true, run: { state: "approved" } },
      { stepId: second, ok: false, error: { code: "CONFLICT" } },
      { stepId: third, ok: true, run: { state: "approved" } }
    ])
  })
})
