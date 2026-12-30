import { eventModel } from "better-apps"
import { describe, expect, it } from "vite-plus/test"
import { day, flows, pathOf, refusal, setup, stepOf, stopTheClock } from "../test/app.js"
import type { Flow } from "./index.js"
import { runModel, type RunRow } from "./schema.js"

stopTheClock()

const record = { subjectType: "invoice", subjectId: "acme-1", flow: "payment" } as const
const payment = {
  name: "Payment",
  steps: [
    { key: "manager", requires: [{ role: "account-manager" }] },
    { key: "finance", requires: [{ group: "finance", when: "overLimit" }], deadline: { dueAfter: 3 * day } },
    { key: "legal", requires: [{ group: "legal" }], on: { reject: "manager" } }
  ]
} as const satisfies Flow

async function started() {
  const app = setup({ payment })
  const view = await app.api.start(record, app.as("dana"))
  return { ...app, stepId: stepOf(view), id: view.run.id }
}

/** A run whose first step is approved, while the app can't say what comes next. */
async function stuck() {
  const app = await started()
  const { api, as, given, stepId, app: created } = app
  given.conditions.overLimit = new Error("The ledger is down.")
  await api.respond({ decision: "approve", stepId }, as("mia"))
  await created.db.updateMany({ model: eventModel, where: [], update: { availableAt: new Date("2000-01-01") } })
  await created.deliverEvents()
  expect((await api.getLatest(record, as("ada"))).run?.blocked).toBe(true)
  return app
}

describe("override at an open step", () => {
  it("decides it whatever its count, and the run goes where that leads", async () => {
    const { api, as, stepId, id, events } = await started()
    const { run } = await api.override({ stepId, decision: "approve", note: "Mia is away." }, as("ada"))
    expect(pathOf({ run })).toBe("manager approved > finance open > running")
    expect(run.steps[0]?.responses).toEqual([])
    expect(events("step.ended")).toMatchObject([{ author: { userId: "ada" }, data: { to: "finance" } }])
    const { entries } = await api.history({ runId: id }, as("ada"))
    expect(entries.find(({ type }) => type === "step.overridden")).toMatchObject({
      person: { userId: "ada" },
      step: { key: "manager" },
      details: { decision: "approve", note: "Mia is away." }
    })
    expect(events("step.overridden")).toMatchObject([
      {
        author: { userId: "ada" },
        data: {
          run: { id },
          step: { key: "manager", state: "approved" },
          decision: "approve",
          to: null,
          note: "Mia is away."
        }
      }
    ])
  })

  it("can refuse the run", async () => {
    const { api, as, stepId, events } = await started()
    const { run } = await api.override({ stepId, decision: "reject" }, as("ada"))
    expect(run.state).toBe("rejected")
    expect(events("run.rejected")).toHaveLength(1)
    expect((await api.status(record, as("dana"))).approved).toBe(false)
  })

  it("sends the run to any step, which asks for everything it can", async () => {
    const { api, as, given, stepId, after } = await started()
    given.conditions.overLimit = false
    const { run } = await api.override({ stepId, decision: "approve", to: "finance" }, as("ada"))
    // The condition says finance isn't needed, but the admin asked for it.
    expect(run).toMatchObject({
      step: { key: "finance", waitingOn: { people: [{ userId: "max" }, { userId: "mia" }] } }
    })
    const on = await api.override({ stepId: stepOf({ run }), decision: "changes", to: "manager" }, as("ada"))
    expect(pathOf(on)).toBe("manager approved > finance changesRequested > manager open > running")
    // The deadline of the step it left does nothing.
    await after(4 * day)
    expect((await api.getLatest(record, as("ada"))).run?.step?.key).toBe("manager")
  })

  it.each(["approved", "rejected"] as const)("ends the run as %s", async (to) => {
    const { api, as, stepId, events } = await started()
    const { run } = await api.override({ stepId, decision: "approve", to }, as("ada"))
    expect(run).toMatchObject({ state: to, step: null })
    expect(events(`run.${to}`)).toHaveLength(1)
    expect((await api.status(record, as("dana"))).approved).toBe(to === "approved")
  })

  it("keeps the votes that were in, and names nobody", async () => {
    const vote = { subjectType: "application", subjectId: "hoa-fence", flow: "structure-application" } as const
    const { api, as, events } = setup(flows)
    const view = await api.start(vote, as("amy"))
    const next = await api.respond({ decision: "approve", stepId: stepOf(view) }, as("stan"))
    await api.respond({ decision: "approve", stepId: stepOf(next) }, as("cal"))
    await api.respond({ decision: "reject", stepId: stepOf(next) }, as("cam"))
    await api.override({ stepId: stepOf(next), decision: "reject" }, as("stan"))
    const ended = events("step.ended").at(-1)
    expect(ended?.data).toMatchObject({ votes: [{ approved: 1, rejected: 1, abstained: 0 }], to: "appeal" })
    expect(JSON.stringify([...events("step.ended"), ...events("run.updated")])).not.toMatch(/"(cal|cam)"/)
  })

  it("needs a decision, and a step the flow has", async () => {
    const { api, as, stepId } = await started()
    expect(await refusal(api.override({ stepId }, as("ada")))).toMatchObject({ code: "INVALID_INPUT" })
    const nowhere = api.override({ stepId, decision: "approve", to: "nowhere" } as never, as("ada"))
    expect(await refusal(nowhere)).toMatchObject({ code: "INVALID_INPUT" })
    expect((await api.getLatest(record, as("ada"))).run?.steps).toMatchObject([{ state: "open" }])
  })

  it("is for the organization's admins", async () => {
    const { api, as, stepId } = await started()
    const by = (who: "mia" | "gus") => refusal(api.override({ stepId, decision: "approve" }, as(who)))
    expect(await by("mia")).toMatchObject({ code: "FORBIDDEN" })
    expect(await by("gus")).toMatchObject({ code: "NOT_FOUND" })
  })

  it("counts once when the last approval comes at the same moment", async () => {
    const { api, as, stepId, events } = await started()
    await Promise.allSettled([
      api.override({ stepId, decision: "approve" }, as("ada")),
      api.respond({ decision: "approve", stepId }, as("mia"))
    ])
    expect(events("step.ended")).toHaveLength(1)
    expect(pathOf(await api.getLatest(record, as("ada")))).toBe("manager approved > finance open > running")
  })
})

describe("override at a step that's decided and stuck", () => {
  it("sends the run on, and leaves what was decided", async () => {
    const { api, as, stepId, events } = await stuck()
    const { run } = await api.override({ stepId, to: "legal", note: "Under the limit." }, as("ada"))
    expect(pathOf({ run })).toBe("manager approved > legal open > running")
    expect(run).toMatchObject({ blocked: false, blockedBy: null })
    expect(run.steps[0]).toMatchObject({ ledTo: "legal", responses: [{ person: { userId: "mia" } }] })
    expect(events("step.ended")).toHaveLength(1)
    expect(events("step.overridden").map(({ data }) => data)).toMatchObject([
      { step: { key: "manager", state: "approved" }, decision: null, to: "legal", note: "Under the limit." }
    ])
  })

  it("tries the usual way again without a step to go to", async () => {
    const { api, as, given, stepId } = await stuck()
    given.conditions.overLimit = true
    const { run } = await api.override({ stepId }, as("ada"))
    expect(pathOf({ run })).toBe("manager approved > finance open > running")
  })

  it("can't change what was decided", async () => {
    const { api, as, stepId } = await stuck()
    const call = api.override({ stepId, decision: "reject", to: "rejected" }, as("ada"))
    expect(await refusal(call)).toMatchObject({ code: "CONFLICT" })
    expect((await api.override({ stepId, decision: "approve", to: "rejected" }, as("ada"))).run.state).toBe("rejected")
  })

  it("refuses a step the run has left", async () => {
    const { api, as, stepId } = await started()
    await api.respond({ decision: "approve", stepId }, as("mia"))
    const call = api.override({ stepId, decision: "approve", to: "approved" }, as("ada"))
    expect(await refusal(call)).toMatchObject({ code: "CLOSED" })
  })
})

it("can only end a run that has been through 500 steps", async () => {
  const { api, app, as, stepId, id } = await started()
  const where = [{ field: "id", value: id }]
  const run = await app.db.findOne<RunRow>({ model: runModel, where })
  await app.db.updateMany({ model: runModel, where, update: { progress: { ...run?.progress, opened: 500 } } })
  const call = api.override({ stepId, decision: "approve", to: "legal" }, as("ada"))
  expect(await refusal(call)).toMatchObject({ code: "LIMIT_EXCEEDED" })
  expect((await api.override({ stepId, decision: "approve", to: "approved" }, as("ada"))).run.state).toBe("approved")
})
