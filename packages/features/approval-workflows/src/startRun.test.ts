import type { Actor } from "better-apps"
import { describe, expect, expectTypeOf, it } from "vite-plus/test"
import { z } from "zod"
import { flows, linkFor, refusal, sam, setup, setupVersioned, stepOf, visit } from "../test/app.js"
import { WorkflowsError, type Flow } from "./index.js"

const review = { name: "Review", steps: [{ key: "legal", requires: [{ group: "legal" }] }] } as const satisfies Flow
const record = { subjectType: "design", subjectId: "acme-site", flow: "review" } as const

describe("start", () => {
  it("opens the first step for whoever starts it, and tells the app who it asks", async () => {
    const { api, as, events } = setup({ review })
    const { run, viewer } = await api.start({ ...record, title: "Homepage", version: "rev-1" }, as("dana"))
    expect(run).toMatchObject({
      ...record,
      spot: null,
      name: "Review",
      title: "Homepage",
      version: "rev-1",
      state: "running",
      starter: { userId: "dana", name: "Dana Designer" },
      step: { key: "legal", state: "open", waitingOn: { people: [{ userId: "lea" }, { userId: "lou" }] } }
    })
    expect(viewer).toMatchObject({ author: { type: "user", userId: "dana" }, canStart: false, canRespond: false })
    expect(events().map(({ type }) => type)).toEqual(["run.started", "step.opened"])
    expect(events("step.opened")).toMatchObject([
      {
        author: { type: "user", userId: "dana" },
        data: {
          run: { id: run?.id, orgId: "acme", state: "running", version: "rev-1" },
          step: { key: "legal", people: [{ userId: "lea" }, { userId: "lou" }], roles: [], checks: [] }
        }
      }
    ])
  })

  it("keeps one open run for each record, spot and flow", async () => {
    const { api, as } = setup({ review })
    await api.start(record, as("dana"))
    expect(await refusal(api.start(record, as("lea")))).toMatchObject({ code: "CONFLICT" })
    const spot = await api.start({ ...record, spot: "frame:hero" }, as("dana"))
    expect(spot.run?.spot).toBe("frame:hero")
  })

  it("starts one run when two people start it at the same moment", async () => {
    const { app, api, as } = setup({ review })
    const calls = await Promise.allSettled([api.start(record, as("dana")), api.start(record, as("mia"))])
    expect(calls.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"])
    expect(calls.find(({ status }) => status === "rejected")).toMatchObject({ reason: { code: "CONFLICT" } })
    expect(await app.db.count({ model: "workflows.run" })).toBe(1)
  })

  it("lets only the server start one without `canStart`", async () => {
    const { api, as, send, identity } = setup({ review }, { subjects: { design: { flows: ["review"] } } })
    expect(await refusal(api.start(record, as("ada")))).toMatchObject({ code: "FORBIDDEN" })
    expect((await send("POST /runs", record, identity.headers("ada"))).status).toBe(403)
    expect((await send("POST /runs", record)).status).toBe(401)
    expect((await api.start(record)).run).toMatchObject({ state: "running", starter: null })
  })

  it("asks `canStart` about the spot and flow, for people who can see the record by the app's own rules", async () => {
    type Asked = { actor: Actor; spot: string | null; flow: string }
    const asked: Asked[] = []
    const { api, as, identity } = setup(
      { review },
      {
        subjects: {
          design: {
            flows: ["review"],
            canStart: ({ actor, spot, flow }: Asked) => {
              asked.push({ actor, spot, flow })
              return true
            }
          }
        }
      }
    )
    await api.start({ ...record, spot: "frame:hero" }, as("dana"))
    expect(asked).toMatchObject([{ actor: { userId: "dana" }, spot: "frame:hero", flow: "review" }])
    expect(await refusal(api.start(record, as("gus")))).toMatchObject({ code: "NOT_FOUND" })
    // A link shows someone the record, and doesn't let them ask for its approval.
    const request = visit([linkFor("acme-site")], identity.headers("cleo"))
    expect(await refusal(api.start(record, { request }))).toMatchObject({ code: "NOT_FOUND" })
    expect(asked).toHaveLength(1)
  })

  it("starts with the version the app says there is, and refuses a browser that sends another", async () => {
    const { api, as, now, send, identity } = setupVersioned({ review }, "2")
    const old = { ...record, version: "1" }
    expect(await refusal(api.start(old, as("dana")))).toMatchObject({ code: "CONFLICT" })
    expect((await send("POST /runs", old, identity.headers("dana"))).status).toBe(409)
    expect(await refusal(api.preview(old, as("dana")))).toMatchObject({ code: "CONFLICT" })
    expect((await api.start(record, as("dana"))).run.version).toBe("2")
    expect((await api.start({ ...record, spot: "hero", version: "2" }, as("dana"))).run.version).toBe("2")
    // The app's server may know of a version it hasn't published yet.
    expect((await api.start({ ...record, spot: "footer", version: "3" })).run.version).toBe("3")
    now.version = null
    expect((await api.start({ ...record, spot: "aside" }, as("dana"))).run.version).toBeNull()
  })

  it("starts one for someone else only from the server", async () => {
    const { api, as } = setup({ review })
    const { run } = await api.start({ ...record, starter: sam })
    expect(run?.starter).toMatchObject({ userId: null, name: "Sam Client", email: "sam@client.test" })
    expect(await refusal(api.start({ ...record, spot: "a", starter: sam }, as("dana")))).toMatchObject({
      code: "INVALID_INPUT"
    })
    expect(
      await refusal(api.start({ ...record, spot: "a", validUntil: new Date("2030-01-01") }, as("dana")))
    ).toMatchObject({ code: "INVALID_INPUT" })
  })

  it("refuses a flow the record can't use", async () => {
    const { app, api, as } = setup(
      { review },
      { subjects: { design: { canStart: () => true }, page: { flows: ["review"] } } }
    )
    expect(await refusal(api.start(record, as("dana")))).toEqual({
      code: "INVALID_INPUT",
      message: 'The "design" subject type has no "review" flow.'
    })
    expect(await app.db.count({ model: "workflows.run" })).toBe(0)
  })

  it("leaves out whoever started it, and anyone named twice", async () => {
    const { api, as, given, app } = setup({ review })
    given.groups.legal = [{ userId: "dana" }, { userId: "lea" }, { name: "Lea", email: "LEA@acme.test" }, sam, sam]
    const { run } = await api.start(record, as("dana"))
    expect(run?.step?.waitingOn?.people).toMatchObject([{ userId: "lea" }, { userId: null, name: "Sam Client" }])
    expect(await app.db.count({ model: "workflows.assignment" })).toBe(2)
  })
})

describe("a run's data and approvers", () => {
  it("can ask someone who has the longest email address there is", async () => {
    const email = `${"a".repeat(64)}@${"b".repeat(61)}.${"c".repeat(61)}.${"d".repeat(60)}.test`
    expect(email).toHaveLength(254)
    const { api, given } = setup({ review })
    given.groups.legal = [{ name: "Sam Client", email }]
    const { run } = await api.start({ ...record, starter: sam })
    expect(run?.step?.waitingOn?.people).toMatchObject([{ userId: null, email }])
  })

  const flow = {
    name: "Payment",
    data: z.object({ amount: z.coerce.number().positive() }),
    steps: [{ key: "sign", requires: [{ chosen: "client" }, { chosen: "lead", when: "overLimit" }] }]
  } as const satisfies Flow
  const base = { subjectType: "invoice", subjectId: "acme-1", flow: "payment" } as const
  const approvers = { client: [sam], lead: [{ userId: "ada" }] }

  it("checks the data with the flow's schema, and gives conditions what it returns", async () => {
    const seen: unknown[] = []
    const { api, as } = setup({ payment: flow }, { conditions: { overLimit: ({ run }) => seen.push(run.data) < 0 } })
    const { run } = await api.start({ ...base, data: { amount: "250" }, approvers }, as("dana"))
    expect(run?.data).toEqual({ amount: 250 })
    expect(seen).toEqual([{ amount: 250 }])
    expect(await refusal(api.start({ ...base, spot: "b", data: { amount: -1 }, approvers }, as("dana")))).toMatchObject(
      {
        code: "INVALID_INPUT"
      }
    )
  })

  it("refuses data a flow has no schema for, and more than 16 KB", async () => {
    const { api, as } = setup({ review, payment: { ...flow, data: z.object({ text: z.string() }) } })
    const withData = { ...record, data: { amount: 1 } }
    // @ts-expect-error A flow without a schema takes no data.
    expect(await refusal(api.start(withData, as("dana")))).toMatchObject({ code: "INVALID_INPUT" })
    expect(
      await refusal(api.start({ ...base, data: { text: "é".repeat(8200) }, approvers }, as("dana")))
    ).toMatchObject({ code: "INVALID_INPUT", message: "The run's `data` must be at most 16 KB." })
  })

  it("refuses more than that as it was given too, whatever the schema keeps", async () => {
    const { api, as } = setup({ payment: flow })
    const data = { amount: 1, extra: "é".repeat(8200) }
    expect(await refusal(api.start({ ...base, data, approvers }, as("dana")))).toMatchObject({
      message: "The run's `data` must be at most 16 KB."
    })
  })

  it("needs someone for each word the flow uses, and no others", async () => {
    const { api, as } = setup({ payment: flow })
    const start = (given: typeof approvers) => api.start({ ...base, data: { amount: 1 }, approvers: given }, as("dana"))
    // @ts-expect-error The flow asks a lead too.
    expect(await refusal(start({ client: [sam] }))).toMatchObject({
      code: "INVALID_INPUT",
      message: 'Choose at least one person for "lead".'
    })
    expect(await refusal(start({ client: [sam], lead: [] }))).toMatchObject({ code: "INVALID_INPUT" })
    // @ts-expect-error The flow has no boss.
    expect(await refusal(start({ ...approvers, boss: [sam] }))).toMatchObject({
      message: 'This flow has nobody called "boss" to choose.'
    })
  })

  it("takes each flow's own data and approvers, by type", () => {
    const { api } = setup({ review, payment: flow })
    type Start = Parameters<typeof api.start>[0]
    expectTypeOf<Extract<Start, { flow: "payment" }>["data"]>().toEqualTypeOf<{ amount: unknown }>()
    expectTypeOf<keyof Extract<Start, { flow: "payment" }>["approvers"]>().toEqualTypeOf<"client" | "lead">()
    expectTypeOf<Extract<Start, { flow: "review" }>["data"]>().toEqualTypeOf<undefined>()
    expectTypeOf<Start["flow"]>().toEqualTypeOf<"review" | "payment">()
  })
})

describe("the before hook", () => {
  it("changes what a run starts with, and not which record it's for", async () => {
    const flow = { ...review, data: z.object({ amount: z.number() }) }
    const { api, as } = setup(
      { review: flow },
      { hooks: { before: { start: ({ input }) => ({ ...input, subjectId: "acme-other", data: { amount: 7 } }) } } }
    )
    const { run } = await api.start({ ...record, data: { amount: 1 } }, as("dana"))
    expect(run).toMatchObject({ subjectId: "acme-site", data: { amount: 7 } })
  })

  it("refuses a run with its own code, and any other error with one of ours", async () => {
    const errors = [new WorkflowsError("FORBIDDEN", "Not on a Friday."), new Error("The database is down.")]
    const { app, api, as } = setup(
      { review },
      {
        hooks: {
          before: {
            start: () => {
              throw errors.shift()
            }
          }
        }
      }
    )
    expect(await refusal(api.start(record, as("dana")))).toEqual({ code: "FORBIDDEN", message: "Not on a Friday." })
    expect(await refusal(api.start(record, as("dana")))).toEqual({
      code: "REJECTED_BY_HOOK",
      message: "This was refused."
    })
    expect(await app.db.count({ model: "workflows.run" })).toBe(0)
  })
})

describe("when the app's code fails", () => {
  it("gives the caller the app's error and saves nothing", async () => {
    const { app, api, as, given, events } = setup(flows)
    const invoice = { subjectType: "invoice", subjectId: "acme-1", flow: "invoice-payment" } as const
    given.groups.staff = new Error("The staff list is down.")
    const application = { subjectType: "application", subjectId: "hoa-1", flow: "structure-application" } as const
    await expect(api.start(application, as("amy"))).rejects.toThrow("The staff list is down.")
    expect(await app.db.count({ model: "workflows.run" })).toBe(0)
    expect(events()).toEqual([])
    given.groups.staff = [{ userId: "stan" }]
    expect((await api.start(application, as("amy"))).run?.state).toBe("running")
    expect((await api.start(invoice, as("dana"))).run?.step?.key).toBe("manager")
  })

  it("refuses to count everyone with a role when the identity can't list them", async () => {
    const vote = {
      name: "Vote",
      steps: [{ key: "board", requires: [{ role: "board", count: "all" }] }]
    } as const satisfies Flow
    const { api, as, identity } = setup({ vote, "invoice-payment": flows["invoice-payment"] })
    identity.listMembers = undefined
    const application = { subjectType: "application", subjectId: "hoa-1" } as const
    expect(await refusal(api.start({ ...application, flow: "vote" }, as("amy")))).toMatchObject({
      code: "INVALID_INPUT"
    })
    expect((await api.start({ ...application, flow: "invoice-payment" }, as("amy"))).run?.blocked).toBe(false)
  })
})

describe("a run's `data`", () => {
  const dated = {
    name: "Dated",
    data: z.object({ due: z.coerce.date(), note: z.string().optional() }),
    steps: [
      { key: "finance", requires: [{ group: "finance", when: "overLimit" }] },
      { key: "legal", requires: [{ group: "legal", when: "overLimit" }] }
    ]
  } as const satisfies Flow

  it("is the same for the app's code before and after it's saved, whatever its schema returns", async () => {
    const seen: unknown[] = []
    const { api, as } = setup({ dated }, { conditions: { overLimit: ({ run }) => seen.push(run.data) > 0 } })
    const input = { ...record, flow: "dated", data: { due: "2026-03-01", note: undefined } } as const
    const started = await api.start(input, as("dana"))
    await api.respond({ decision: "approve", stepId: stepOf(started) }, as("mia"))
    const facts = { due: "2026-03-01T00:00:00.000Z" }
    expect(seen.length).toBeGreaterThan(1)
    for (const data of [started.run?.data, ...seen]) {
      expect(data).toStrictEqual(facts)
    }
  })

  it("is refused when JSON can't hold it", async () => {
    const huge = { ...dated, data: z.object({ due: z.coerce.bigint() }) } as const satisfies Flow
    const { api, as } = setup({ dated: huge })
    expect(await refusal(api.start({ ...record, flow: "dated", data: { due: "9" } }, as("dana")))).toMatchObject({
      code: "INVALID_INPUT"
    })
  })
})

describe("startMany", () => {
  it("says which run the app's own code failed for, reports why, and starts the rest", async () => {
    const down = new Error("The ledger is down.")
    const { api, as, errors, events } = setup(
      { review: { ...review, steps: [{ key: "legal", requires: [{ group: "legal", when: "overLimit" }] }] } },
      {
        conditions: {
          overLimit: ({ run }) => {
            if (run.spot === "2") {
              throw down
            }
            return true
          }
        }
      }
    )
    const { batch, results } = await api.startMany(
      { runs: ["1", "2", "3"].map((spot) => ({ ...record, spot })) },
      as("dana")
    )
    expect(results).toMatchObject([
      { ok: true, run: { spot: "1", batch } },
      { ok: false, error: { code: "INTERNAL_ERROR", message: "Something went wrong." } },
      { ok: true, run: { spot: "3", batch } }
    ])
    expect(errors).toEqual([down])
    expect(events("run.started")).toHaveLength(2)
  })

  it("starts what it can, and says why it couldn't start the rest", async () => {
    const { api, as, events } = setup({ review })
    await api.start({ ...record, spot: "2" }, as("dana"))
    const { batch, results } = await api.startMany(
      { runs: ["1", "2", "3"].map((spot) => ({ ...record, spot })) },
      as("dana")
    )
    expect(results).toMatchObject([
      { ok: true, run: { spot: "1", batch } },
      { ok: false, error: { code: "CONFLICT", message: "This is already waiting for approval." } },
      { ok: true, run: { spot: "3", batch } }
    ])
    expect(events("run.started").map(({ data }) => data)).toMatchObject([
      { run: { batch: null } },
      { run: { batch } },
      { run: { batch } }
    ])
  })
})

describe("workflows()", () => {
  it("refuses a flow that can't work when the app starts, and says why", () => {
    const broken = { name: "Broken", steps: [{ key: "legal", requires: [{ group: "lawyers" }] }] }
    expect(() => setup({ broken })).toThrow(/^The "broken" flow can't be used:\n- "legal": .*lawyers/)
    expect(() => setup({ "Not a key": review })).toThrow("must have a key of lowercase words joined by hyphens")
    expect(() => setup({ review }, { subjects: { design: { flows: ["other"] } } })).toThrow(
      'uses the "other" flow, which doesn\'t exist'
    )
    expect(() => setup({ review }, { subjects: {} })).toThrow("at least one subject type")
  })

  it("keeps the flow a run started with", async () => {
    const { app, api, as } = setup({ review })
    const { run } = await api.start(record, as("dana"))
    const [row] = await app.db.findMany({ model: "workflows.run" })
    expect(row).toMatchObject({ id: run?.id, definition: review, flowVersion: null })
    expect(stepOf({ run })).toBe(run?.steps[0]?.id)
  })
})
