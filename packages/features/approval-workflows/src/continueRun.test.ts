import { eventModel } from "better-apps"
import { describe, expect, it } from "vite-plus/test"
import { pathOf, refusal, setup, stepOf } from "../test/app.js"
import type { Flow } from "./index.js"

const record = { subjectType: "invoice", subjectId: "acme-1", flow: "payment" } as const
const payment = {
  name: "Payment",
  steps: [
    { key: "manager", requires: [{ role: "account-manager" }] },
    { key: "finance", requires: [{ group: "finance", when: "overLimit" }] },
    { key: "legal", requires: [{ group: "legal" }] }
  ]
} as const satisfies Flow

/** An invoice its manager approved while the limit couldn't be read. */
async function stuck() {
  const app = setup({ payment })
  const { api, as, given, app: created } = app
  const started = await api.start(record, as("dana"))
  given.conditions.overLimit = new Error("The ledger is down.")
  const stepId = stepOf(started)
  const view = await api.respond({ decision: "approve", stepId }, as("mia"))
  /** Delivers events as if time had passed. */
  const deliver = async () => {
    await created.db.updateMany({ model: eventModel, where: [], update: { availableAt: new Date("2000-01-01") } })
    await created.deliverEvents()
  }
  return { ...app, stepId, view, deliver }
}

describe("when the app's code can't say where a decided step leads", () => {
  it("keeps the decision and waits, without skipping the review that couldn't be worked out", async () => {
    const { api, as, view, stepId, errors, events } = await stuck()
    expect(pathOf(view)).toBe("manager approved > running")
    expect(view.run).toMatchObject({ blocked: false, steps: [{ ledTo: null }] })
    expect(errors).toMatchObject([{ message: "The ledger is down." }])
    expect(events("step.ended")).toMatchObject([{ data: { to: null } }])
    // It's decided, so nothing said about it since counts.
    expect(await refusal(api.retract({ stepId }, as("mia")))).toMatchObject({ code: "CLOSED" })
    expect(await refusal(api.respond({ decision: "reject", stepId }, as("max")))).toMatchObject({ code: "CLOSED" })
    expect(await refusal(api.requireApproval(record))).toMatchObject({ code: "NOT_APPROVED" })
  })

  it("moves on once the app can say, and names nobody for it", async () => {
    const { api, as, given, deliver, events } = await stuck()
    given.conditions.overLimit = true
    await deliver()
    const { run } = await api.getLatest(record, as("dana"))
    expect(pathOf({ run })).toBe("manager approved > finance open > running")
    expect(run?.steps[0]?.ledTo).toBe("finance")
    expect(events("step.opened").at(-1)).toMatchObject({ actor: null, author: null })
    await deliver()
    expect((await api.getLatest(record, as("dana"))).run?.steps).toHaveLength(2)
  })

  it("tells the admins what failed when it takes too long, and never the error, and still moves on after", async () => {
    const { app, api, as, given, deliver, events } = await stuck()
    await deliver()
    expect((await api.getLatest(record, as("ada"))).run).toMatchObject({
      blocked: true,
      blockedBy: { condition: "overLimit" }
    })
    const [blocked] = events("run.blocked")
    expect(blocked?.data).toMatchObject({ step: { key: "manager" }, blockedBy: { condition: "overLimit" } })
    expect(JSON.stringify(blocked)).not.toContain("ledger")
    expect(events("run.blocked")).toHaveLength(1)
    given.conditions.overLimit = false
    await deliver()
    expect((await api.getLatest(record, as("ada"))).run).toMatchObject({
      blocked: false,
      steps: [{ key: "manager" }, { key: "finance", state: "passedOver" }, { key: "legal", state: "open" }]
    })
    expect(await app.db.count({ model: eventModel })).toBe(0)
  })

  it("names the group that failed", async () => {
    const { api, as, given, deliver } = await stuck()
    given.conditions.overLimit = true
    given.groups.finance = new Error("The team list is down.")
    await deliver()
    expect((await api.getLatest(record, as("ada"))).run?.blockedBy).toEqual({ group: "finance" })
  })

  it("can still be cancelled, and then stays that way", async () => {
    const { api, as, given, deliver, view } = await stuck()
    await api.cancel({ runId: view.run?.id ?? "" }, as("dana"))
    given.conditions.overLimit = true
    await deliver()
    expect(pathOf(await api.getLatest(record, as("dana")))).toBe("manager approved > cancelled")
  })
})

describe("a vote that ends a run once the app's code works again", () => {
  /** Lea and Lou vote while the limit can't be read, and then it can. */
  async function voted(closed: boolean) {
    const vote = {
      name: "Vote",
      steps: [
        { key: "vote", requires: [{ group: "legal", vote: { closed } }] },
        { key: "finance", requires: [{ group: "finance", when: "overLimit" }] }
      ]
    } as const satisfies Flow
    const { api, as, given, app, events, delivered } = setup({ vote })
    const started = await api.start({ ...record, flow: "vote" }, as("dana"))
    const stepId = stepOf(started)
    given.conditions.overLimit = new Error("The ledger is down.")
    delivered.splice(0)
    await api.respond({ decision: "approve", stepId }, as("lea"))
    await api.respond({ decision: "approve", stepId, note: "Fine." }, as("lou"))
    expect(events("run.approved")).toEqual([])
    given.conditions.overLimit = false
    await app.db.updateMany({ model: eventModel, where: [], update: { availableAt: new Date("2000-01-01") } })
    await app.deliverEvents()
    return { approved: events("run.approved"), delivered }
  }

  it("still never says who voted, when the vote is closed", async () => {
    const { approved, delivered } = await voted(true)
    expect(approved).toMatchObject([
      { actor: null, author: null, data: { response: null, votes: [{ approved: 2, rejected: 0 }] } }
    ])
    expect(JSON.stringify(delivered)).not.toMatch(/"lea"|"lou"|Fine\./)
  })

  it("says whose vote decided it, when the vote is open", async () => {
    const { approved } = await voted(false)
    expect(approved).toMatchObject([{ data: { response: { person: { userId: "lou" }, note: "Fine." } } }])
  })
})

describe("a condition that gives no answer", () => {
  it("counts as failing, rather than as `false`", async () => {
    const { api, as } = setup({ payment }, { conditions: { overLimit: () => undefined as never } })
    const started = await api.start(record, as("dana"))
    const { run } = await api.respond({ decision: "approve", stepId: stepOf(started) }, as("mia"))
    expect(pathOf({ run })).toBe("manager approved > running")
  })
})
