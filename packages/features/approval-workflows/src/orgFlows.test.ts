import { describe, expect, expectTypeOf, it } from "vite-plus/test"
import { refusal, setup, stepOf, stopTheClock, type UserId } from "../test/app.js"
import type { BeforeHooks, Definition, Flow, WorkflowsOptions } from "./index.js"
import { WorkflowsError } from "./index.js"
import type { OrgSubjectTypeOf } from "./options.js"
import { flowModel, type FlowRow } from "./schema.js"

stopTheClock()

const signOff = { name: "Sign-off", steps: [{ key: "legal", requires: [{ group: "legal" }] }] } as const satisfies Flow
const design = { subjectType: "design", subjectId: "acme-site" } as const
const invoice = { subjectType: "invoice", subjectId: "acme-1" } as const
const twoSteps = {
  name: "Two steps",
  steps: [
    { key: "legal", requires: [{ group: "legal" }] },
    { key: "finance", requires: [{ group: "finance", when: "overLimit" }] }
  ]
} satisfies Definition
const input = { key: "two-steps", subjectTypes: ["design"], definition: twoSteps } as const

function app(extra: Partial<Omit<WorkflowsOptions, "flows" | "subjects">> = {}) {
  return setup(
    { "sign-off": signOff },
    {
      subjects: {
        design: { flows: ["sign-off"], orgFlows: true, canStart: () => true },
        invoice: { flows: ["sign-off"], canStart: () => true }
      },
      ...extra
    }
  )
}

/** An app where acme's admin has made a flow. */
async function withFlow(extra: Parameters<typeof app>[0] = {}) {
  const made = app(extra)
  const { flow } = await made.api.createFlow(input, made.as("ada"))
  const start = async (who: UserId = "dana", more: object = {}) =>
    made.api.start({ ...design, flow: "two-steps", ...more }, made.as(who))
  const change = async (update: Partial<FlowRow>) =>
    made.app.db.updateMany({ model: flowModel, where: [{ field: "key", value: "two-steps" }], update })
  return { ...made, flow, start, change }
}

describe("a flow an organization makes", () => {
  it("takes a record through its steps, as one in code does", async () => {
    const { api, as, given, start, events, flow } = await withFlow()
    expect(flow).toEqual({ ...input, name: "Two steps", enabled: true, version: 1, problems: [] })
    expect(events("flow.created")).toMatchObject([
      { author: { userId: "ada" }, data: { flow: { orgId: "acme", key: "two-steps", version: 1 } } }
    ])
    given.conditions.overLimit = false
    const started = await start()
    expect(started.run).toMatchObject({ flow: "two-steps", name: "Two steps", step: { key: "legal" } })
    const { run } = await api.respond({ decision: "approve", stepId: stepOf(started) }, as("lea"))
    expect(run.state).toBe("approved")
    expect((await api.status({ ...design, flow: "two-steps" }, as("dana"))).approved).toBe(true)
  })

  it("takes any facts, up to 16 KB", async () => {
    const { start } = await withFlow()
    const { run } = await start("dana", { data: { total: 30_000, lines: ["Paint"] } })
    expect(run.data).toEqual({ total: 30_000, lines: ["Paint"] })
    expect(await refusal(start("dana", { spot: "hero", data: { text: "x".repeat(17_000) } }))).toEqual({
      code: "INVALID_INPUT",
      message: "The run's `data` must be at most 16 KB."
    })
  })

  it("belongs to that organization alone", async () => {
    const { api, as, start } = await withFlow()
    expect((await api.listFlows(undefined, as("gus"))).flows).toEqual([])
    expect(await refusal(api.getFlow({ flow: "two-steps" }, as("gus")))).toMatchObject({ code: "NOT_FOUND" })
    const theirs = await refusal(start("gus", { subjectId: "globex-site" }))
    expect(theirs).toEqual({
      code: "INVALID_INPUT",
      message: 'The "design" subject type has no "two-steps" flow.'
    })
    await api.createFlow({ ...input, definition: signOff }, as("gus"))
    expect((await api.getFlow({ flow: "two-steps" }, as("ada"))).flow.name).toBe("Two steps")
  })

  it("isn't mentioned to someone who can't start a run on the record", async () => {
    const { start } = await withFlow()
    const known = await refusal(start("gus"))
    expect(known).toMatchObject({ code: "NOT_FOUND" })
    expect(await refusal(start("gus", { flow: "no-such-flow" }))).toEqual(known)
  })

  it("keeps a run on the steps it started with, whatever happens to the flow", async () => {
    const { api, as, start } = await withFlow()
    const started = await start("dana", { version: "v1" })
    await api.updateFlow({ flow: "two-steps", definition: signOff }, as("ada"))
    await api.removeFlow({ flow: "two-steps" }, as("ada"))
    await api.changed({ ...design, flow: "two-steps", version: "v2", data: { total: 1 } })
    const { run } = await api.getLatest({ ...design, flow: "two-steps" }, as("lea"))
    expect(run).toMatchObject({ version: "v2", data: { total: 1 }, step: { key: "legal" } })
    const next = await api.respond({ decision: "approve", stepId: stepOf({ run }) }, as("lea"))
    expect(next.run.step?.key).toBe("finance")
    expect(started.run.name).toBe("Two steps")
  })

  it("can only be started where the viewer could start it", async () => {
    const { api, as } = await withFlow()
    const canStart = async (flow: string) => (await api.getLatest({ ...design, flow }, as("dana"))).viewer.canStart
    expect(await canStart("two-steps")).toBe(true)
    expect(await canStart("no-such-flow")).toBe(false)
    expect(await refusal(api.getLatest({ ...invoice, flow: "two-steps" } as never, as("dana")))).toMatchObject({
      code: "NOT_FOUND"
    })
    await api.updateFlow({ flow: "two-steps", enabled: false }, as("ada"))
    expect(await canStart("two-steps")).toBe(false)
  })
})

describe("who can change flows", () => {
  const calls = {
    createFlow: async ({ api }: ReturnType<typeof app>, by: object) => api.createFlow({ ...input, key: "other" }, by),
    updateFlow: async ({ api }: ReturnType<typeof app>, by: object) =>
      api.updateFlow({ flow: "two-steps", enabled: false }, by),
    removeFlow: async ({ api }: ReturnType<typeof app>, by: object) => api.removeFlow({ flow: "two-steps" }, by),
    getFlow: async ({ api }: ReturnType<typeof app>, by: object) => api.getFlow({ flow: "two-steps" }, by),
    listFlows: async ({ api }: ReturnType<typeof app>, by: object) => api.listFlows(undefined, by)
  }

  it.each(Object.entries(calls))("is only the admins, for %s", async (_name, call) => {
    const made = await withFlow()
    expect(await refusal(call(made, made.as("dana")))).toMatchObject({ code: "FORBIDDEN" })
    expect(await refusal(call(made, { actor: null }))).toMatchObject({ code: "UNAUTHENTICATED" })
    // Server code says which organization it means.
    expect(await refusal(call(made, {}))).toMatchObject({ code: "INVALID_INPUT" })
  })

  it("lets only server code name an organization", async () => {
    const { api, as } = await withFlow()
    expect(await refusal(api.listFlows({ orgId: "acme" }, as("gus")))).toMatchObject({ code: "INVALID_INPUT" })
    expect(await refusal(api.listFlows({ orgId: "acme" }, as("ada")))).toMatchObject({ code: "INVALID_INPUT" })
    expect((await api.listFlows({ orgId: "acme" })).flows).toHaveLength(1)
    expect((await api.listFlows({ orgId: null })).flows).toEqual([])
  })
})

describe("createFlow", () => {
  const legal = twoSteps.steps[0]
  const problems: [string, object, { path: unknown; message: string }][] = [
    [
      "a group the app doesn't have",
      { definition: { name: "Bad", steps: [legal, { key: "two", requires: [{ group: "nobody" }] }] } },
      { path: ["definition", "steps", 1], message: "nobody" }
    ],
    [
      "a detour's condition the app doesn't have",
      {
        definition: {
          name: "Bad",
          steps: [{ ...legal, on: { reject: "again" } }],
          detours: [{ key: "again", requires: [{ group: "legal", when: "raining" }], on: { approve: "legal" } }]
        }
      },
      { path: ["definition", "detours", 0], message: "raining" }
    ],
    [
      "records whose organizations can't make flows",
      { subjectTypes: ["invoice"] },
      { path: ["definition"], message: "invoice" }
    ]
  ]

  it.each(problems)("refuses %s, and says where", async (_what, change, { path, message }) => {
    const { api, as } = app()
    const error: unknown = await api
      .createFlow({ ...input, ...change } as never, as("ada"))
      .catch((caught: unknown) => caught)
    expect(error).toMatchObject({
      code: "INVALID_INPUT",
      issues: [{ path, message: expect.stringContaining(message) }]
    })
    expect((await api.listFlows(undefined, as("ada"))).flows).toEqual([])
  })

  it.each([
    ["code", { definition: { ...twoSteps, data: {} } }],
    ["a key that isn't lowercase words", { key: "Two_Steps" }],
    ["more than 64 KB", { definition: { ...twoSteps, steps: manySteps() } }]
  ])("refuses %s", async (_what, change) => {
    const { api, as } = app()
    const call = api.createFlow({ ...input, ...change } as never, as("ada"))
    expect(await refusal(call)).toMatchObject({ code: "INVALID_INPUT" })
  })

  it("refuses to count everyone with a role when nobody can list them", async () => {
    const { api, as, identity } = app()
    Reflect.set(identity, "listMembers", undefined)
    const steps = [{ key: "all", requires: [{ role: "manager", count: "all" as const }] }]
    const call = api.createFlow({ ...input, definition: { name: "All", steps } }, as("ada"))
    expect(await refusal(call)).toMatchObject({ code: "INVALID_INPUT", message: expect.stringContaining("manager") })
    const some = [{ key: "all", requires: [{ role: "manager", count: 2 }] }]
    expect((await api.createFlow({ ...input, definition: { name: "Two", steps: some } }, as("ada"))).flow.version).toBe(
      1
    )
  })

  it("refuses a key that's taken, by the app or the organization", async () => {
    const { api, as } = await withFlow()
    for (const key of ["sign-off", "two-steps"]) {
      expect(await refusal(api.createFlow({ ...input, key }, as("ada")))).toMatchObject({ code: "TAKEN" })
    }
  })

  it("keeps one of two made at once with the same key", async () => {
    const { api, as } = app()
    const made = await Promise.allSettled([api.createFlow(input, as("ada")), api.createFlow(input, as("ada"))])
    expect(made.filter(({ status }) => status === "fulfilled")).toHaveLength(1)
    expect(made.find(({ status }) => status === "rejected")).toMatchObject({ reason: { code: "TAKEN" } })
  })

  it("stops at 100", async () => {
    const { api, app: created, as } = app()
    const { name, ...definition } = twoSteps
    const row = { orgId: "acme", subjectTypes: ["design"], name, definition, enabled: true, version: 1 }
    await created.db.createMany({
      model: flowModel,
      data: Array.from({ length: 100 }, (_, index) => ({ ...row, id: `flow-${index}`, key: `flow-n${index}` }))
    })
    expect(await refusal(api.createFlow(input, as("ada")))).toMatchObject({ code: "LIMIT_EXCEEDED" })
  })
})

describe("updateFlow", () => {
  it("changes only what it's given", async () => {
    const { api, as, events } = await withFlow()
    const renamed = { ...twoSteps, name: "Renamed" }
    expect(await api.updateFlow({ flow: "two-steps", definition: renamed }, as("ada"))).toMatchObject({
      flow: { name: "Renamed", definition: renamed, enabled: true, version: 2 }
    })
    expect(await api.updateFlow({ flow: "two-steps", enabled: false }, as("ada"))).toMatchObject({
      flow: { name: "Renamed", enabled: false, version: 3 }
    })
    expect(events("flow.updated").map(({ data }) => data)).toMatchObject([
      { flow: { version: 2, name: "Renamed" } },
      { flow: { version: 3, enabled: false } }
    ])
  })

  it("saves nothing when it changes nothing, so the version stays as it was", async () => {
    const { api, as, flow, events, app: made } = await withFlow()
    const [before] = await made.db.findMany<FlowRow>({ model: flowModel })
    const same = {
      definition: { steps: twoSteps.steps, name: twoSteps.name },
      subjectTypes: ["design"],
      enabled: true
    } as const
    expect(await api.updateFlow({ flow: "two-steps", ifVersion: 1, ...same }, as("ada"))).toEqual({ flow })
    expect(await made.db.findMany<FlowRow>({ model: flowModel })).toEqual([before])
    expect(events("flow.updated")).toEqual([])
    const late = api.updateFlow({ flow: "two-steps", ifVersion: 2, ...same }, as("ada"))
    expect(await refusal(late)).toMatchObject({ code: "CONFLICT" })
  })

  it("refuses a version that isn't the latest, and changes nothing when nothing is sent", async () => {
    const { api, as, events } = await withFlow()
    await api.updateFlow({ flow: "two-steps", ifVersion: 1, enabled: false }, as("ada"))
    const late = api.updateFlow({ flow: "two-steps", ifVersion: 1, enabled: true }, as("ada"))
    expect(await refusal(late)).toMatchObject({ code: "CONFLICT" })
    const before = events("flow.updated").length
    expect(await api.updateFlow({ flow: "two-steps" }, as("ada"))).toMatchObject({
      flow: { enabled: false, version: 2 }
    })
    expect(events("flow.updated")).toHaveLength(before)
    expect(await refusal(api.updateFlow({ flow: "nothing", enabled: true }, as("ada")))).toMatchObject({
      code: "NOT_FOUND"
    })
    expect(await api.getFlow({ flow: "two-steps" }, as("ada"))).toMatchObject({ flow: { enabled: false, version: 2 } })
  })

  it("keeps both of two changes made at once", async () => {
    const { api, as } = await withFlow()
    await Promise.all([
      api.updateFlow({ flow: "two-steps", enabled: false }, as("ada")),
      api.updateFlow({ flow: "two-steps", definition: { ...twoSteps, name: "Renamed" } }, as("ada"))
    ])
    expect(await api.getFlow({ flow: "two-steps" }, as("ada"))).toMatchObject({
      flow: { name: "Renamed", enabled: false, version: 3 }
    })
  })
})

describe("removeFlow", () => {
  it("takes the flow away, and nothing starts with it since", async () => {
    const { api, as, start, events } = await withFlow()
    const stale = api.removeFlow({ flow: "two-steps", ifVersion: 7 }, as("ada"))
    expect(await refusal(stale)).toMatchObject({ code: "CONFLICT" })
    expect(await api.removeFlow({ flow: "two-steps", ifVersion: 1 }, as("ada"))).toBeUndefined()
    expect(events("flow.removed")).toMatchObject([{ data: { flow: { key: "two-steps" } } }])
    expect(await refusal(start())).toMatchObject({ code: "INVALID_INPUT" })
    expect(await refusal(api.removeFlow({ flow: "two-steps" }, as("ada")))).toMatchObject({ code: "NOT_FOUND" })
  })

  it("removes it once when two people do at the same moment, and says so to the other", async () => {
    const { api, as, events } = await withFlow()
    const remove = async () => api.removeFlow({ flow: "two-steps" }, as("ada"))
    const removed = await Promise.allSettled([remove(), remove()])
    expect(removed.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"])
    expect(removed.find(({ status }) => status === "rejected")).toMatchObject({ reason: { code: "NOT_FOUND" } })
    expect(events("flow.removed")).toHaveLength(1)
  })
})

describe("a flow that can't be used now", () => {
  it("starts nothing while it's off", async () => {
    const { api, as, start } = await withFlow()
    await api.updateFlow({ flow: "two-steps", enabled: false }, as("ada"))
    expect(await refusal(start())).toEqual({ code: "INVALID_INPUT", message: 'The "Two steps" flow is turned off.' })
    await api.updateFlow({ flow: "two-steps", enabled: true }, as("ada"))
    expect((await start()).run.state).toBe("running")
  })

  it("says why when a deploy removes a name it uses, and can still be turned off", async () => {
    const { api, as, start, change } = await withFlow()
    const steps = [{ key: "legal", requires: [{ group: "legal", when: "gone" }] }]
    await change({ definition: { steps } })
    expect(await refusal(start())).toMatchObject({ code: "INVALID_INPUT" })
    const { flows } = await api.listFlows(undefined, as("ada"))
    expect(flows).toMatchObject([{ problems: [{ step: "legal", message: expect.stringContaining("gone") }] }])
    expect(await api.updateFlow({ flow: "two-steps", enabled: false }, as("ada"))).toMatchObject({
      flow: { enabled: false }
    })
  })

  it("gives way to a flow in code with its key", async () => {
    const { api, as, change } = await withFlow()
    await change({ key: "sign-off" })
    const { run } = await api.start({ ...design, flow: "sign-off" }, as("dana"))
    expect(run.name).toBe("Sign-off")
    const { flows } = await api.listFlows(undefined, as("ada"))
    expect(flows).toMatchObject([{ key: "sign-off", problems: [{ step: null }] }])
  })
})

describe("the app's hooks for flows", () => {
  it("can change a flow before it's saved, and refuse one", async () => {
    const before = {
      createFlow: ({ input: given }) => ({ ...given, enabled: false }),
      updateFlow: () => {
        throw new WorkflowsError("FORBIDDEN", "Your plan has no flow changes.")
      },
      removeFlow: () => {
        throw new Error("Not today.")
      }
    } satisfies BeforeHooks
    const { api, as, flow } = await withFlow({ hooks: { before } })
    expect(flow.enabled).toBe(false)
    expect(await refusal(api.updateFlow({ flow: "two-steps", enabled: true }, as("ada")))).toEqual({
      code: "FORBIDDEN",
      message: "Your plan has no flow changes."
    })
    expect(await refusal(api.removeFlow({ flow: "two-steps" }, as("ada")))).toMatchObject({ code: "REJECTED_BY_HOOK" })
    expect((await api.listFlows(undefined, as("ada"))).flows).toMatchObject([{ version: 1 }])
  })
})

describe("the types", () => {
  it("take any flow's key only for records whose organizations can make them", () => {
    const { api } = app()
    type Start = Parameters<typeof api.start>[0]
    expectTypeOf<{ subjectType: "design"; subjectId: string; flow: string }>().toExtend<Start>()
    expectTypeOf<{ subjectType: "invoice"; subjectId: string; flow: "sign-off" }>().toExtend<Start>()
    expectTypeOf<{ subjectType: "invoice"; subjectId: string; flow: string }>().not.toExtend<Start>()
    expectTypeOf<Parameters<typeof api.createFlow>[0]["subjectTypes"]>().toEqualTypeOf<readonly "design"[]>()
    const closed = setup({ "sign-off": signOff }).api
    type Latest = Parameters<typeof closed.getLatest>[0]
    expectTypeOf<{ subjectType: "design"; subjectId: string; flow: "sign-off" }>().toExtend<Latest>()
    expectTypeOf<{ subjectType: "design"; subjectId: string; flow: string }>().not.toExtend<Latest>()
    type Subjects = { design: { orgFlows: boolean }; invoice: { orgFlows: false }; page: { flows: readonly string[] } }
    expectTypeOf<OrgSubjectTypeOf<{ flows: Record<never, never>; subjects: Subjects }>>().toEqualTypeOf<"design">()
    expectTypeOf<OrgSubjectTypeOf<WorkflowsOptions>>().toEqualTypeOf<string>()
  })
})

function manySteps() {
  return Array.from({ length: 700 }, (_, index) => ({
    key: `step-${index}`,
    name: "A step with a name that's long enough to add up",
    requires: [{ group: "legal" }]
  }))
}
