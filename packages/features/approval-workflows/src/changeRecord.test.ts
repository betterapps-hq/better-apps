import { eventModel } from "better-apps"
import { describe, expect, it } from "vite-plus/test"
import { z } from "zod"
import { pathOf, refusal, setup, stepOf } from "../test/app.js"
import type { Flow } from "./index.js"

const design = { subjectType: "design", subjectId: "acme-site" } as const
const record = { ...design, flow: "review" } as const
const review = {
  name: "Review",
  data: z.object({ amount: z.number() }),
  steps: [
    { key: "designer", requires: [{ starter: true }], revises: true },
    { key: "finance", requires: [{ group: "finance", when: "overLimit" }] },
    { key: "legal", requires: [{ group: "legal", count: "all" }], on: { changes: "designer" } },
    { key: "manager", requires: [{ role: "account-manager" }] }
  ]
} as const satisfies Flow
const byAmount = {
  conditions: {
    overLimit: ({ run }: { run: { data: Record<string, unknown> | null } }) => Number(run.data?.amount) > 500
  }
}

/** A design at its legal step, with one of the two approvals it needs. */
async function atLegal({ keepPlace = false } = {}) {
  const app = setup({ review: { ...review, keepPlace } }, byAmount)
  const { api, as } = app
  const started = await api.start({ ...record, version: "v1", data: { amount: 100 } }, as("dana"))
  const ready = await api.respond({ decision: "approve", stepId: stepOf(started) }, as("dana"))
  await api.respond({ decision: "approve", stepId: stepOf(ready) }, as("lea"))
  const now = async () => (await api.getLatest(record, as("ada"))).run
  return { ...app, stepId: stepOf(ready), now }
}

describe("changed", () => {
  it("sends a run back to its first step for a new version, so everyone sees the final one", async () => {
    const { api, as, stepId, now, events } = await atLegal()
    const { runs } = await api.changed({ ...design, version: "v2" })
    expect(runs).toMatchObject([{ version: "v2", step: { key: "designer" } }])
    expect(pathOf({ run: await now() })).toBe(
      "designer approved > finance passedOver > legal cancelled > designer open > running"
    )
    expect(events("run.updated")).toMatchObject([
      { data: { run: { version: "v2" }, changed: ["version"], wentBack: true } }
    ])
    // Someone who still has the old version open can't approve the new one with it.
    expect(await refusal(api.respond({ decision: "approve", stepId }, as("lou")))).toMatchObject({ code: "CLOSED" })
  })

  it("asks a step's people again where it is, in a flow that keeps its place", async () => {
    const { api, as, stepId, now } = await atLegal({ keepPlace: true })
    await api.changed({ ...design, version: "v2" })
    const run = await now()
    expect(pathOf({ run })).toBe("designer approved > finance passedOver > legal cancelled > legal open > running")
    expect(run?.step).toMatchObject({ responses: [], waitingOn: { people: [{ userId: "lea" }, { userId: "lou" }] } })
    expect(run?.step?.id).not.toBe(stepId)
    await api.respond({ decision: "approve", stepId: stepOf({ run }) }, as("lou"))
    expect((await now())?.step?.key).toBe("legal")
  })

  it("never leaves out a step that applies now, even in a flow that keeps its place", async () => {
    const { api, now } = await atLegal({ keepPlace: true })
    await api.changed({ ...record, data: { amount: 9000 } })
    const run = await now()
    expect(run).toMatchObject({ data: { amount: 9000 }, version: "v1", step: { key: "finance", state: "open" } })
  })

  it("doesn't interrupt the people making the changes, and checks what applies once they're done", async () => {
    const { api, as, now, events } = await atLegal()
    await api.respond({ decision: "changes", stepId: stepOf({ run: await now() }) }, as("lou"))
    const stepId = stepOf({ run: await now() })
    await api.changed({ ...record, version: "v2", data: { amount: 9000 } })
    expect(events("run.updated")).toMatchObject([{ data: { changed: ["version", "data"], wentBack: false } }])
    expect((await now())?.step?.id).toBe(stepId)
    const { run } = await api.respond({ decision: "approve", stepId }, as("dana"))
    expect(run.step?.key).toBe("finance")
  })

  it.each([false, true])("asks them again once they've answered, with `keepPlace` %s", async (keepPlace) => {
    const { app, api, as, given } = setup({
      review: {
        name: "Review",
        steps: [
          { key: "legal", requires: [{ group: "legal" }] },
          { key: "designer", requires: [{ starter: true }], revises: true },
          { key: "finance", requires: [{ group: "finance", when: "overLimit" }] }
        ],
        keepPlace
      }
    })
    const started = await api.start({ ...record, version: "v1" }, as("dana"))
    const revising = await api.respond({ decision: "approve", stepId: stepOf(started) }, as("lea"))
    given.conditions.overLimit = new Error("The ledger is down.")
    const waiting = await api.respond({ decision: "approve", stepId: stepOf(revising) }, as("dana"))
    expect(pathOf(waiting)).toBe("legal approved > designer approved > running")
    // The answer was about the old version, so it can't approve the new one once the ledger is back.
    await api.changed({ ...design, version: "v2" })
    given.conditions.overLimit = false
    await app.db.updateMany({ model: eventModel, where: [], update: { availableAt: new Date("2000-01-01") } })
    await app.deliverEvents()
    const { run } = await api.getLatest(record, as("ada"))
    expect(run).toMatchObject({ version: "v2", state: "running", step: { key: keepPlace ? "designer" : "legal" } })
    expect((await api.status({ ...record, version: "v2" })).approved).toBe(false)
  })

  it("goes to a step that applies now before one a detour would lead to", async () => {
    const [, finance] = review.steps
    const { api, as } = setup(
      {
        review: {
          name: "Review",
          data: review.data,
          steps: [finance, { key: "legal", requires: [{ group: "legal" }] }],
          detours: [{ key: "starter", requires: [{ starter: true }], revises: true, on: { approve: "legal" } }]
        }
      },
      byAmount
    )
    const started = await api.start({ ...record, version: "v1", data: { amount: 100 } }, as("dana"))
    const back = await api.respond({ decision: "changes", stepId: stepOf(started) }, as("lea"))
    await api.changed({ ...record, data: { amount: 9000 } })
    const { run } = await api.respond({ decision: "approve", stepId: stepOf(back) }, as("dana"))
    expect(pathOf({ run })).toBe(
      "finance passedOver > legal changesRequested > starter approved > finance open > running"
    )
  })

  it("does nothing the second time, whatever order the facts are in", async () => {
    const facts = { ...review, data: z.object({ amount: z.number(), currency: z.string() }) } as const satisfies Flow
    const { api, as, events } = setup({ review: facts }, byAmount)
    await api.start({ ...record, version: "v1", data: { amount: 1, currency: "usd" } }, as("dana"))
    await api.changed({ ...record, version: "v1", data: { currency: "usd", amount: 1 } })
    expect(events("run.updated")).toEqual([])
  })

  it("renames a run without moving it", async () => {
    const { api, stepId, now, events } = await atLegal()
    await api.changed({ ...record, title: "Homepage, again" })
    expect(await now()).toMatchObject({
      title: "Homepage, again",
      step: { id: stepId, responses: [{ decision: "approve" }] }
    })
    expect(events("run.updated")).toMatchObject([{ data: { changed: ["title"], wentBack: false } }])
  })

  it("reaches every spot's run on the record, or one spot's, and leaves decided runs alone", async () => {
    const one = { name: "One", steps: [{ key: "legal", requires: [{ group: "legal" }] }] } as const satisfies Flow
    const { api, as } = setup({ review: one })
    const start = async (spot: string | undefined) =>
      stepOf(await api.start({ ...record, version: "v1", spot }, as("dana")))
    const [whole, hero] = [await start(undefined), await start("hero"), await start("footer")]
    await api.respond({ decision: "approve", stepId: whole }, as("lea"))
    const { runs } = await api.changed({ ...design, version: "v2" })
    expect(runs.map(({ spot, version }) => [spot, version]).sort()).toEqual([
      ["footer", "v2"],
      ["hero", "v2"]
    ])
    expect((await api.changed({ ...design, spot: "hero", version: "v3" })).runs).toHaveLength(1)
    expect(await refusal(api.respond({ decision: "approve", stepId: hero }, as("lea")))).toMatchObject({
      code: "CLOSED"
    })
    expect(await api.requireApproval({ ...record, version: "v1" })).toMatchObject({ state: "approved" })
    expect((await api.status({ ...record, version: "v2" })).approved).toBe(false)
  })

  it("leaves alone a run that's about the record however it changes", async () => {
    const { api, as, events } = setup({ review }, byAmount)
    const started = await api.start({ ...record, data: { amount: 100 } }, as("dana"))
    const { runs } = await api.changed({ ...design, version: "v2" })
    expect(runs).toMatchObject([{ version: null, step: { id: stepOf(started) } }])
    expect(events("run.updated")).toEqual([])
  })

  it("changes nothing when the app's code fails, and finishes when it's called again", async () => {
    const { given, api, as } = setup({
      review: { name: "Review", steps: [{ key: "legal", requires: [{ group: "legal" }] }] }
    })
    for (const spot of ["one", "two"]) {
      await api.start({ ...record, version: "v1", spot }, as("dana"))
    }
    const { legal } = given.groups
    given.groups.legal = new Error("The team list is down.")
    await expect(api.changed({ ...design, version: "v2" })).rejects.toThrow("The team list is down.")
    const versions = async () => (await api.list(design)).runs.map(({ run }) => [run.version, run.steps.length])
    expect(await versions()).toEqual([
      ["v1", 1],
      ["v1", 1]
    ])
    given.groups.legal = legal ?? []
    await api.changed({ ...design, version: "v2" })
    expect(await versions()).toEqual([
      ["v2", 2],
      ["v2", 2]
    ])
  })

  it("is only for the app's server, and says what it needs", async () => {
    const { api, send, identity } = setup({ review }, byAmount)
    const response = await send("POST /changed", { ...design, version: "v2" }, identity.headers("ada"))
    expect(response.status).toBe(404)
    expect(await refusal(api.changed({ ...design } as never))).toMatchObject({ code: "INVALID_INPUT" })
    expect(await refusal(api.changed({ ...design, data: { amount: 1 } } as never))).toEqual({
      code: "INVALID_INPUT",
      message: "Name the `flow` that this `data` or `title` is for."
    })
    expect(await refusal(api.changed({ ...record, data: { amount: "lots" } } as never))).toMatchObject({
      code: "INVALID_INPUT"
    })
  })
})
