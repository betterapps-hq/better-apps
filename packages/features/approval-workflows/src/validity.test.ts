import { eventModel } from "better-apps"
import { describe, expect, it } from "vite-plus/test"
import { z } from "zod"
import { day, refusal, setup, setupVersioned, stepOf, stopTheClock, type UserId } from "../test/app.js"
import type { Flow, WorkflowsOptions } from "./index.js"
import { WorkflowsError } from "./index.js"
import { runModel } from "./schema.js"

stopTheClock()

const record = { subjectType: "design", subjectId: "acme-contract", flow: "review" } as const
const contract = {
  name: "Contract",
  steps: [{ key: "legal", requires: [{ group: "legal" }] }],
  valid: { for: 30 * day, remindBefore: 7 * day }
} as const satisfies Flow
const lasting = { name: "Contract", steps: contract.steps } as const satisfies Flow

async function approved<const F extends Flow>(
  flow: F,
  { extra = {}, validUntil }: { extra?: Partial<Omit<WorkflowsOptions, "flows">>; validUntil?: Date } = {}
) {
  const app = setup({ review: flow as Flow }, extra)
  const { api, as } = app
  const started = await api.start({ ...record, version: "v1", validUntil })
  const { run } = await api.respond({ decision: "approve", stepId: stepOf(started) }, as("lea"))
  const isApproved = async () => (await api.status({ ...record, version: "v1" })).approved
  return { ...app, id: run.id, run, isApproved }
}

const from = (seconds: number) => new Date(Date.now() + seconds * 1000)

describe("an approval that runs out", () => {
  it("says so before, and lapses at its time", async () => {
    const { api, as, after, events, isApproved, run, app } = await approved(contract)
    const validUntil = from(30 * day)
    expect(run.validUntil).toEqual(validUntil)
    expect(events("run.approved")).toMatchObject([{ data: { validUntil: validUntil.toISOString() } }])
    await after(23 * day)
    expect(events("run.lapsing")).toMatchObject([
      { actor: null, author: null, data: { run: { state: "approved" }, validUntil: validUntil.toISOString() } }
    ])
    expect([await isApproved(), events("run.lapsed").length]).toEqual([true, 0])
    await after(7 * day)
    expect(events("run.lapsed")).toMatchObject([{ data: { run: { state: "lapsed" } } }])
    expect((await api.getLatest(record, as("ada"))).run?.state).toBe("lapsed")
    expect(await refusal(api.requireApproval({ ...record, version: "v1" }))).toMatchObject({ code: "NOT_APPROVED" })
    expect(events("run.lapsing")).toHaveLength(1)
    expect(await app.db.count({ model: eventModel })).toBe(0)
  })

  it("counts as lapsed from that moment, before any event says so", async () => {
    const { api, as } = await approved(contract)
    const at = (seconds: number) => ({ ...as("dana"), createdAt: from(seconds) })
    const input = { ...record, version: "v1" }
    expect(await api.status(input, at(30 * day - 1))).toMatchObject({ approved: true, latest: { state: "approved" } })
    expect(await api.status(input, at(30 * day))).toMatchObject({ approved: false, latest: { state: "lapsed" } })
  })

  it("can't end before it starts", async () => {
    const { api } = setup({ review: contract })
    expect(await refusal(api.start({ ...record, validUntil: from(0) }))).toEqual({
      code: "INVALID_INPUT",
      message: "The end date must be in the future."
    })
  })

  it("ends when the server says instead, and never by default", async () => {
    const dated = await approved(contract, { validUntil: from(10 * day) })
    await dated.after(3 * day)
    expect([await dated.isApproved(), dated.events("run.lapsing").length]).toEqual([true, 1])
    await dated.after(7 * day)
    expect(await dated.isApproved()).toBe(false)
    const forever = await approved(lasting)
    expect(forever.events("run.approved")).toMatchObject([{ data: { validUntil: null } }])
    await forever.after(1000 * day)
    expect(await forever.isApproved()).toBe(true)
  })
})

describe("an approval that was renewed", () => {
  const input = { ...record, version: "v1" }

  it("runs out without a word, and the new one says so at its own time", async () => {
    const { api, as, after, events, id, isApproved, app } = await approved(contract)
    await after(20 * day)
    const renewed = await api.renew({ runId: id }, as("dana"))
    await api.respond({ decision: "approve", stepId: stepOf(renewed) }, as("lea"))
    await after(3 * day)
    await after(7 * day)
    expect([events("run.lapsing"), events("run.lapsed")]).toEqual([[], []])
    expect(await isApproved()).toBe(true)
    expect(await app.db.findOne({ model: runModel, where: [{ field: "id", value: id }] })).toMatchObject({
      state: "lapsed"
    })
    await after(13 * day)
    await after(7 * day)
    for (const type of ["run.lapsing", "run.lapsed"] as const) {
      expect(events(type)).toMatchObject([{ data: { run: { id: renewed.run.id } } }])
    }
    expect(await isApproved()).toBe(false)
  })

  it("says nothing either when the new run was rejected", async () => {
    const { api, as, after, events, id } = await approved(contract)
    const renewed = await api.renew({ runId: id }, as("dana"))
    await api.respond({ decision: "reject", stepId: stepOf(renewed) }, as("lea"))
    await after(30 * day)
    expect(events("run.lapsed")).toEqual([])
  })

  it("still says so while the new run isn't decided, and when it was cancelled", async () => {
    const open = await approved(contract)
    await open.api.renew({ runId: open.id }, open.as("dana"))
    await open.after(30 * day)
    expect(open.events("run.lapsed")).toMatchObject([{ data: { run: { id: open.id } } }])
    const cancelled = await approved(contract)
    const renewed = await cancelled.api.renew({ runId: cancelled.id }, cancelled.as("dana"))
    await cancelled.api.cancel({ runId: renewed.run.id }, cancelled.as("dana"))
    await cancelled.after(30 * day)
    expect(cancelled.events("run.lapsed")).toMatchObject([{ data: { run: { id: cancelled.id } } }])
  })

  it.each([
    { was: "v1", now: "v2", isReplaced: false },
    { was: "v1", now: undefined, isReplaced: false },
    { was: undefined, now: "v1", isReplaced: false },
    { was: undefined, now: undefined, isReplaced: true }
  ])("counts as replaced only by a run for the same version: $was, then $now", async ({ was, now, isReplaced }) => {
    const { api, as, after, events } = setup({ review: contract })
    const ids = []
    for (const version of [was, now]) {
      const started = await api.start({ ...record, version })
      ids.push((await api.respond({ decision: "approve", stepId: stepOf(started) }, as("lea"))).run.id)
      await after(day)
    }
    await after(28 * day)
    expect(await api.status({ ...input, version: was })).toMatchObject({ approved: isReplaced })
    await after(0)
    expect(events("run.lapsed").map(({ data }) => (data as { run: { id: string } }).run.id)).toEqual(
      isReplaced ? [] : [ids[0]]
    )
  })
})

describe("extend", () => {
  it("moves the end for an admin, with nobody asked, and the old date does nothing", async () => {
    const { api, as, after, events, id, isApproved } = await approved(contract)
    const validUntil = from(60 * day)
    const { run } = await api.extend({ runId: id, validUntil }, as("ada"))
    expect(run).toMatchObject({ state: "approved", validUntil })
    expect(events("run.extended")).toMatchObject([
      { author: { userId: "ada" }, data: { validUntil: validUntil.toISOString() } }
    ])
    await after(30 * day)
    expect(events("run.lapsing")).toEqual([])
    expect(await isApproved()).toBe(true)
    await after(30 * day)
    expect(await isApproved()).toBe(false)
  })

  it("takes ISO text with an offset over HTTP, and nothing else", async () => {
    const { send, identity, id } = await approved(contract)
    const extend = async (validUntil: unknown) => {
      const response = await send(`PATCH /runs/${id}`, { validUntil }, identity.headers("ada"))
      return [response.status, await response.json()]
    }
    expect(await extend("2026-05-01T09:00:00+02:00")).toMatchObject([
      200,
      { run: { validUntil: "2026-05-01T07:00:00.000Z" } }
    ])
    for (const wrong of ["2026-05-01", "2026-05-01T09:00:00", 1_777_618_800_000, null]) {
      expect(await extend(wrong)).toMatchObject([400, { error: { code: "INVALID_INPUT" } }])
    }
  })

  it.each<[string, UserId | null, string]>([
    ["the person who approved it", "lea", "FORBIDDEN"],
    ["another organization's admin", "gus", "NOT_FOUND"],
    ["someone signed out", null, "UNAUTHENTICATED"]
  ])("refuses %s", async (_who, userId, code) => {
    const { api, as, id, run } = await approved(contract)
    const caller = userId === null ? { actor: null } : as(userId)
    expect(await refusal(api.extend({ runId: id, validUntil: from(60 * day) }, caller))).toMatchObject({ code })
    expect((await api.get({ runId: id })).run?.validUntil).toEqual(run.validUntil)
  })

  it("refuses an approval that has run out, and a date that has passed", async () => {
    const { api, as, after, id } = await approved(contract)
    expect(await refusal(api.extend({ runId: id, validUntil: from(0) }, as("ada")))).toEqual({
      code: "INVALID_INPUT",
      message: "The new end date must be in the future."
    })
    await after(30 * day)
    expect(await refusal(api.extend({ runId: id, validUntil: from(day) }, as("ada")))).toMatchObject({ code: "CLOSED" })
  })

  it("refuses a run that isn't approved, and says whether it could still be", async () => {
    const { api, as, id } = await approved(contract)
    const { run } = await api.renew({ runId: id }, as("dana"))
    const extend = async () => refusal(api.extend({ runId: run.id, validUntil: from(day) }, as("ada")))
    expect(await extend()).toMatchObject({ code: "CONFLICT" })
    await api.cancel({ runId: run.id }, as("dana"))
    expect(await extend()).toMatchObject({ code: "CLOSED" })
  })
})

describe("renew", () => {
  it("asks everyone again, while the old approval stands until the new run is decided", async () => {
    const { api, as, after, id, isApproved, events } = await approved(contract)
    await after(25 * day)
    const renewed = await api.renew({ runId: id }, as("dana"))
    expect(renewed.run).toMatchObject({ state: "running", version: "v1", starter: { userId: "dana" } })
    expect(renewed.run.id).not.toBe(id)
    expect(events("run.started").at(-1)?.data).toMatchObject({ renews: id })
    expect(await isApproved()).toBe(true)
    const { run } = await api.respond({ decision: "approve", stepId: stepOf(renewed) }, as("lea"))
    expect(run.validUntil).toEqual(from(30 * day))
    await after(5 * day)
    expect(await isApproved()).toBe(true)
  })

  it("asks about the record as it is now, when the app says which version that is", async () => {
    const { api, as, now } = setupVersioned({ review: contract }, "1")
    const started = await api.start(record, as("dana"))
    await api.respond({ decision: "approve", stepId: stepOf(started) }, as("lea"))
    now.version = "2"
    const { run } = await api.renew({ runId: started.run.id }, as("dana"))
    expect(run.version).toBe("2")
  })

  it("takes the approval away when the new run is rejected", async () => {
    const { api, as, id, isApproved } = await approved(contract)
    const renewed = await api.renew({ runId: id }, as("dana"))
    await api.respond({ decision: "reject", stepId: stepOf(renewed) }, as("lea"))
    expect(await isApproved()).toBe(false)
  })

  it("lasts as long as the approval it renews, when the server set that one's end", async () => {
    const { api, as, after, id } = await approved(lasting, { validUntil: from(10 * day) })
    await after(20 * day)
    const renewed = await api.renew({ runId: id }, as("dana"))
    const { run } = await api.respond({ decision: "approve", stepId: stepOf(renewed) }, as("lea"))
    expect(run.validUntil).toEqual(from(10 * day))
  })

  it("lasts as long as the server gave the first one, however late that was approved", async () => {
    const { api, as, after } = setup({ review: lasting })
    const started = await api.start({ ...record, validUntil: from(10 * day) })
    await after(9 * day)
    let { run } = await api.respond({ decision: "approve", stepId: stepOf(started) }, as("lea"))
    for (let count = 0; count < 2; count += 1) {
      const renewed = await api.renew({ runId: run.id }, as("dana"))
      await after(5 * day)
      run = (await api.respond({ decision: "approve", stepId: stepOf(renewed) }, as("lea"))).run
      expect(run).toMatchObject({ state: "approved", validUntil: from(10 * day) })
    }
  })

  it("lasts that long too when the first one ran out before it was approved", async () => {
    const { api, as, after } = setup({ review: lasting })
    const started = await api.start({ ...record, validUntil: from(day) })
    await after(2 * day)
    const { run } = await api.respond({ decision: "approve", stepId: stepOf(started) }, as("lea"))
    expect(run.state).toBe("lapsed")
    const renewed = await api.renew({ runId: run.id }, as("dana"))
    const next = await api.respond({ decision: "approve", stepId: stepOf(renewed) }, as("lea"))
    expect(next.run).toMatchObject({ state: "approved", validUntil: from(day) })
  })

  it("gives the flow's schema what the first run was given, or what the record changed to", async () => {
    const flow = {
      name: "Invoice",
      data: z.object({ dollars: z.number(), due: z.string().transform(Number) }).transform(({ dollars, due }) => ({
        cents: dollars * 100,
        due
      })),
      steps: contract.steps
    } as const satisfies Flow
    const { api, as } = setup({ review: flow })
    const started = await api.start({ ...record, data: { dollars: 5, due: "14" } }, as("dana"))
    expect(started.run.data).toEqual({ cents: 500, due: 14 })
    let { run } = await api.respond({ decision: "approve", stepId: stepOf(started) }, as("lea"))
    let renewed = await api.renew({ runId: run.id }, as("dana"))
    expect(renewed.run.data).toEqual({ cents: 500, due: 14 })
    await api.changed({ ...record, data: { dollars: 7, due: "30" } })
    const now = await api.get({ runId: renewed.run.id }, as("dana"))
    run = (await api.respond({ decision: "approve", stepId: stepOf(now) }, as("lea"))).run
    renewed = await api.renew({ runId: run.id }, as("dana"))
    expect(renewed.run.data).toEqual({ cents: 700, due: 30 })
  })

  it("starts from nothing again when the first run was given nothing", async () => {
    const data = z.object({ dollars: z.number() }).prefault({ dollars: 5 })
    const flow = {
      name: "Invoice",
      data: data.transform(({ dollars }) => ({ cents: dollars * 100 })),
      steps: contract.steps
    } as const satisfies Flow
    const { api, as } = setup({ review: flow })
    const started = await api.start({ ...record, data: undefined }, as("dana"))
    const { run } = await api.respond({ decision: "approve", stepId: stepOf(started) }, as("lea"))
    expect((await api.renew({ runId: run.id }, as("dana"))).run.data).toEqual({ cents: 500 })
  })

  it("reads the app's facts again, so an old amount can't pass for a new one", async () => {
    let amount = 100
    const flow = {
      name: "Invoice",
      data: z.object({ amount: z.number() }),
      steps: [
        { key: "legal", requires: [{ group: "legal" }] },
        { key: "finance", requires: [{ group: "finance", when: "overLimit" }] }
      ]
    } as const satisfies Flow
    const { api, as } = setup(
      { review: flow },
      {
        conditions: { overLimit: ({ run }) => Number(run.data?.amount) > 500 },
        hooks: { before: { start: ({ input }) => ({ ...input, data: { amount } }) } }
      }
    )
    const started = await api.start({ ...record, data: { amount } }, as("dana"))
    const { run } = await api.respond({ decision: "approve", stepId: stepOf(started) }, as("lea"))
    expect(run.state).toBe("approved")
    amount = 9000
    const renewed = await api.renew({ runId: run.id }, as("dana"))
    const next = await api.respond({ decision: "approve", stepId: stepOf(renewed) }, as("lea"))
    expect(next.run.step?.key).toBe("finance")
  })

  it("is for whoever can start a run, and only the server without `canStart`", async () => {
    const asked: string[] = []
    const { api, as, id } = await approved(contract, {
      extra: {
        subjects: { design: { flows: ["review"] } },
        hooks: {
          before: {
            renew: ({ input }) => {
              asked.push(input.runId)
              return input
            }
          }
        }
      }
    })
    expect(await refusal(api.renew({ runId: id }, as("dana")))).toMatchObject({ code: "FORBIDDEN" })
    expect(await refusal(api.renew({ runId: id }, as("gus")))).toMatchObject({ code: "NOT_FOUND" })
    // Signing in could help whoever isn't, and it says the same about a run that doesn't exist.
    for (const runId of [id, "gone"]) {
      expect(await refusal(api.renew({ runId }, { actor: null }))).toMatchObject({ code: "UNAUTHENTICATED" })
    }
    expect(asked).toEqual([])
    expect((await api.renew({ runId: id })).run.state).toBe("running")
  })

  it("keeps the person it was started for when the server renews it", async () => {
    const { api, as } = setup({ review: contract })
    const started = await api.start(record, as("dana"))
    const { run } = await api.respond({ decision: "approve", stepId: stepOf(started) }, as("lea"))
    expect((await api.renew({ runId: run.id })).run.starter).toMatchObject({ userId: "dana" })
  })

  it("refuses a run that wasn't approved, and one that's open again already", async () => {
    const { api, as, id } = await approved(contract)
    const renewed = await api.renew({ runId: id }, as("dana"))
    expect(await refusal(api.renew({ runId: renewed.run.id }, as("dana")))).toMatchObject({ code: "CONFLICT" })
    expect(await refusal(api.renew({ runId: id }, as("dana")))).toEqual({
      code: "CONFLICT",
      message: "This is already waiting for approval."
    })
    await api.cancel({ runId: renewed.run.id }, as("dana"))
    expect(await refusal(api.renew({ runId: renewed.run.id }, as("dana")))).toEqual({
      code: "CLOSED",
      message: "Only an approval can be renewed."
    })
  })

  it("asks its own hook first", async () => {
    const refuse = () => {
      throw new WorkflowsError("FORBIDDEN", "Ask for a new contract instead.")
    }
    const { api, as, id } = await approved(contract, { extra: { hooks: { before: { renew: refuse } } } })
    expect(await refusal(api.renew({ runId: id }, as("dana")))).toMatchObject({
      message: "Ask for a new contract instead."
    })
  })
})
