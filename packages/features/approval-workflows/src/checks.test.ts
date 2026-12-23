import { describe, expect, it, vi } from "vite-plus/test"
import { day, hour, named, pathOf, refusal, sam, setup, stepOf, stopTheClock, visit, type UserId } from "../test/app.js"
import type { Flow, WorkflowsOptions } from "./index.js"
import { WorkflowsError } from "./index.js"

stopTheClock()

const design = { subjectType: "design", subjectId: "acme-site" } as const
const record = { ...design, flow: "review" } as const
const review = {
  name: "Review",
  steps: [
    { key: "designer", requires: [{ starter: true }], revises: true },
    { key: "brand", requires: [{ check: "brand" }, { group: "legal" }], on: { reject: "designer" } },
    { key: "finance", requires: [{ group: "finance" }], on: { changes: "designer" } }
  ]
} as const satisfies Flow
const only = { name: "Brand", steps: [{ key: "brand", requires: [{ check: "brand" }] }] } as const satisfies Flow
const token = "release-token-0123456789-0123456789"

/** A design at its brand step, which also asks legal. */
async function atBrand(extra: Partial<Omit<WorkflowsOptions, "flows">> = {}) {
  const app = setup({ review }, extra)
  const { api, as } = app
  const started = await api.start({ ...record, version: "v1" }, as("dana"))
  const stepId = stepOf(await api.approve({ stepId: stepOf(started) }, as("dana")))
  const now = async () => (await api.get(record, as("ada"))).run
  const path = async () => pathOf({ run: await now() })
  return { ...app, runId: started.run.id, stepId, now, path }
}

describe("respond", () => {
  it("counts for a check, and moves the run once everyone else has answered too", async () => {
    const { api, as, stepId, path, events } = await atBrand()
    const run = await api.respond({ stepId, check: "brand", decision: "approve", note: "All on brand." })
    expect(run?.step).toMatchObject({ waitingOn: { people: [{ userId: "lea" }, { userId: "lou" }], checks: [] } })
    expect(events("response.recorded").at(-1)).toMatchObject({
      author: null,
      data: { response: { person: null, check: "brand", decision: "approve", note: "All on brand." } }
    })
    await api.approve({ stepId }, as("lea"))
    expect(await path()).toBe("designer approved > brand approved > finance open > running")
  })

  it("leads where a person's answer would", async () => {
    const { api, stepId, path } = await atBrand()
    await api.respond({ stepId, check: "brand", decision: "reject", note: "3 colors are off.", data: { issues: 3 } })
    expect(await path()).toBe("designer approved > brand rejected > designer open > running")
    const other = await atBrand()
    await other.api.respond({ stepId: other.stepId, check: "brand", decision: "changes" })
    expect(await other.path()).toBe("designer approved > brand changesRequested > starter open > running")
  })

  it("keeps a check's latest answer while its step is open", async () => {
    const { api, runId, stepId, now, path } = await atBrand()
    const entries = async () => (await api.history({ id: runId })).entries.length
    const answer = { stepId, check: "brand", decision: "approve", data: { checked: 10, issues: 0 } } as const
    await api.respond(answer)
    const before = await entries()
    await api.respond({ ...answer, data: { issues: 0, checked: 10 } })
    expect(await entries()).toBe(before)
    await api.respond({ ...answer, note: "Checked again." })
    expect((await now())?.step?.responses).toMatchObject([{ check: "brand", note: "Checked again." }])
    await api.respond({ stepId, check: "brand", decision: "reject" })
    expect(await path()).toBe("designer approved > brand rejected > designer open > running")
  })

  it("takes the same decision again after the step has ended, and refuses another", async () => {
    const { api, as, stepId, path } = await atBrand()
    await api.respond({ stepId, check: "brand", decision: "approve" })
    await api.approve({ stepId }, as("lea"))
    const before = await path()
    expect(await api.respond({ stepId, check: "brand", decision: "approve" })).toMatchObject({ state: "running" })
    expect(await refusal(api.respond({ stepId, check: "brand", decision: "reject" }))).toMatchObject({
      code: "CONFLICT"
    })
    expect(await path()).toBe(before)
  })

  it("refuses a late job for a step that has opened again since", async () => {
    const { api, as, stepId, now } = await atBrand()
    await api.reject({ stepId }, as("lea"))
    await api.approve({ stepId: stepOf({ run: await now() }) }, as("dana"))
    const late = api.respond({ stepId, check: "brand", decision: "approve" })
    expect(await refusal(late)).toMatchObject({ code: "CONFLICT" })
    expect((await now())?.step).toMatchObject({ key: "brand", state: "open", responses: [] })
  })

  it("refuses a step that doesn't ask the check, and one that doesn't exist", async () => {
    const { api, stepId } = await atBrand()
    expect(await refusal(api.respond({ stepId, check: "payment", decision: "approve" }))).toEqual({
      code: "INVALID_INPUT",
      message: 'That step doesn\'t wait on the "payment" check.'
    })
    expect(await refusal(api.respond({ stepId: "nope", check: "brand", decision: "approve" }))).toMatchObject({
      code: "NOT_FOUND"
    })
  })

  it("comes too late once a deadline has ended the step, before any event says so", async () => {
    const flow = {
      name: "Brand",
      steps: [{ ...only.steps[0], deadline: { dueAfter: hour }, on: { overdue: "rejected" } }]
    } as const satisfies Flow
    const { api, as } = setup({ review: flow })
    const stepId = stepOf(await api.start(record, as("dana")))
    const answer = { check: "brand", decision: "approve" } as const
    const late = { createdAt: new Date(Date.now() + hour * 1000) }
    expect(await refusal(api.respond({ stepId, ...answer }, late))).toMatchObject({ code: "CONFLICT" })
    expect(await api.respond({ ...record, ...answer }, late)).toBeNull()
  })

  it("keeps one answer when a job sends it twice at once", async () => {
    const { api, runId, stepId } = await atBrand()
    const answer = { stepId, check: "brand", decision: "approve" } as const
    await Promise.all([api.respond(answer), api.respond(answer)])
    const { entries } = await api.history({ id: runId })
    expect(entries.filter(({ response }) => response?.check === "brand")).toHaveLength(1)
  })

  it("asks its own hook, which can't change the step or the check", async () => {
    const { api, stepId, now } = await atBrand({
      hooks: {
        before: {
          respond: ({ input, step, actor }) => {
            if (input.decision === "reject" && !input.note) {
              throw new WorkflowsError("INVALID_INPUT", "Say what's wrong.")
            }
            return { ...input, stepId: "other", check: "payment", note: `${input.note} ${step?.key} ${String(actor)}` }
          }
        }
      }
    })
    expect(await refusal(api.respond({ stepId, check: "brand", decision: "reject" }))).toMatchObject({
      message: "Say what's wrong."
    })
    await api.respond({ stepId, check: "brand", decision: "approve", note: "Fine." })
    expect((await now())?.step?.responses).toMatchObject([{ check: "brand", note: "Fine. brand null" }])
  })

  it("refuses more than 4 KB of data", async () => {
    const { api, stepId } = await atBrand()
    const large = { stepId, check: "brand", decision: "approve", data: { log: "x".repeat(5000) } } as const
    expect(await refusal(api.respond(large))).toMatchObject({ code: "INVALID_INPUT" })
  })

  it("is only for the app's server", async () => {
    const { post, stepId, identity } = await atBrand()
    const input = { stepId, check: "brand" }
    const headers = identity.headers("ada")
    const statuses = await Promise.all([
      post("respond", { ...input, decision: "approve" }, headers),
      post("respondUrl", input, headers),
      post("retract", input, headers)
    ])
    expect(statuses.map(({ status }) => status)).toEqual([404, 404, 403])
  })
})

describe("respond by naming the record", () => {
  const approve = { ...record, version: "v1", check: "brand", decision: "approve" } as const

  it("answers whichever step is waiting on the check", async () => {
    const { api, now } = await atBrand()
    expect(await api.respond(approve)).toMatchObject({ step: { key: "brand" } })
    expect((await now())?.step?.responses).toMatchObject([{ check: "brand", decision: "approve" }])
  })

  it("never counts an answer for an old version, and needs the version when the run has one", async () => {
    const { api, now } = await atBrand()
    expect(await api.respond({ ...approve, version: "v0" })).toBeNull()
    expect(await refusal(api.respond({ ...approve, version: undefined }))).toEqual({
      code: "INVALID_INPUT",
      message: "Say which `version` this is about, since the run has one."
    })
    expect((await now())?.step?.responses).toEqual([])
  })

  it("doesn't count when the version changes while the answer is on its way", async () => {
    const app = setup(
      { review: only },
      {
        hooks: {
          before: {
            respond: async ({ input }) => {
              await app.api.changed({ ...design, version: "v2" })
              return input
            }
          }
        }
      }
    )
    await app.api.start({ ...record, version: "v1" }, app.as("dana"))
    expect(await app.api.respond(approve)).toBeNull()
    expect((await app.api.get(record, app.as("dana"))).run).toMatchObject({ state: "running", version: "v2" })
  })

  it("returns null when no step is waiting yet, and keeps nothing", async () => {
    const { api, as } = setup({ review })
    expect(await api.respond(approve)).toBeNull()
    const started = await api.start({ ...record, version: "v1" }, as("dana"))
    expect(await api.respond(approve)).toBeNull()
    const { run } = await api.approve({ stepId: stepOf(started) }, as("dana"))
    expect(run.step).toMatchObject({ key: "brand", responses: [], waitingOn: { checks: ["brand"] } })
  })

  it("takes a repeat from a program that never heard back, wherever the run has got to", async () => {
    const { api, as, runId, stepId, path } = await atBrand()
    await api.respond(approve)
    const moved = await api.approve({ stepId }, as("lea"))
    const before = await path()
    expect(await api.respond(approve)).toMatchObject({ id: runId, step: { key: "finance" } })
    expect(await api.respond({ ...approve, decision: "reject" })).toBeNull()
    expect(await api.respond({ ...approve, version: "v0" })).toBeNull()
    expect(await path()).toBe(before)
    await api.approve({ stepId: stepOf(moved) }, as("mia"))
    expect(await api.respond(approve)).toMatchObject({ id: runId, state: "approved" })
  })

  it("takes a repeat of an answer that sent the run back", async () => {
    const { api, runId } = await atBrand()
    const reject = { ...approve, decision: "reject" } as const
    await api.respond(reject)
    expect(await api.respond(reject)).toMatchObject({ id: runId, step: { key: "designer" } })
    expect(await api.respond(approve)).toBeNull()
  })

  it("doesn't take new work for a repeat when someone else at its step sent the run back", async () => {
    const { api, as, stepId, runId, now } = await atBrand()
    await api.respond(approve)
    await api.reject({ stepId }, as("lea"))
    expect((await now())?.step?.key).toBe("designer")
    expect(await api.respond(approve)).toBeNull()
    // Its step opens again, and waits for a new answer.
    await api.approve({ stepId: stepOf({ run: await now() }) }, as("dana"))
    expect(await api.respond(approve)).toMatchObject({ id: runId, step: { key: "brand", waitingOn: { checks: [] } } })
  })

  it("doesn't take new work for a repeat, once the run has gone back or the record has changed", async () => {
    const back = await atBrand()
    await back.api.respond(approve)
    const { run } = await back.api.approve({ stepId: back.stepId }, back.as("lea"))
    await back.api.requestChanges({ stepId: stepOf({ run }) }, back.as("mia"))
    expect(await back.api.respond(approve)).toBeNull()

    const last = await atBrand()
    await last.api.approve({ stepId: last.stepId }, last.as("lea"))
    const ended = await last.api.respond(approve)
    expect(ended?.step?.key).toBe("finance")
    await last.api.requestChanges({ stepId: stepOf({ run: ended }) }, last.as("mia"))
    expect(await last.api.respond(approve)).toBeNull()

    const changed = await atBrand()
    await changed.api.respond({ ...approve, decision: "reject" })
    await changed.api.changed({ ...design, version: "v2" })
    expect(await changed.api.respond({ ...approve, version: "v2", decision: "reject" })).toBeNull()
  })
})

describe("repeating an answer that names the record", () => {
  const approve = { ...record, check: "brand", decision: "approve" } as const
  const reject = { ...approve, decision: "reject" } as const
  const draft = { key: "draft", requires: [{ check: "brand" }] } as const
  const legal = { key: "legal", requires: [{ group: "legal" }] } as const
  const final = { key: "final", requires: [{ check: "brand" }] } as const
  const manager = { key: "manager", requires: [{ group: "finance" }] } as const

  /** A run at its first step, with what a program outside the app gets when it answers. */
  async function begin(flow: Omit<Flow, "name">, extra: Partial<Omit<WorkflowsOptions, "flows">> = {}) {
    const app = setup({ review: { name: "Review", ...flow } }, extra)
    const { api, as } = app
    await api.start(record, as("dana"))
    const now = async () => (await api.get(record, as("ada"))).run
    const at = async () => (await now())?.step?.key ?? (await now())?.state
    const stepId = async () => stepOf({ run: await now() })
    const answer = async (given: typeof approve | typeof reject) => ((await api.respond(given)) ? "counted" : null)
    return { ...app, now, at, stepId, answer }
  }

  it("doesn't count between two steps that ask the check, but does for the second and once the run ends", async () => {
    const { api, as, at, stepId, answer } = await begin({ steps: [draft, legal, final, manager] })
    expect([await answer(approve), await at(), await answer(approve)]).toEqual(["counted", "legal", null])
    await api.approve({ stepId: await stepId() }, as("lea"))
    expect([await at(), await answer(approve)]).toEqual(["final", "counted"])
    expect([await at(), await answer(approve)]).toEqual(["manager", null])
    await api.approve({ stepId: await stepId() }, as("mia"))
    expect([await at(), await answer(approve)]).toEqual(["approved", "counted"])
  })

  it("doesn't count after a later step that asked the check ended without it", async () => {
    const timed = { ...final, deadline: { dueAfter: hour }, on: { overdue: "rejected" } } as const
    const { app, api, as, at, stepId, answer } = await begin({ steps: [draft, legal, timed] })
    await answer(approve)
    await api.approve({ stepId: await stepId() }, as("lea"))
    vi.setSystemTime(new Date(Date.now() + hour * 1000))
    expect(await answer(approve)).toBeNull()
    await app.deliverEvents()
    expect([await at(), await answer(approve)]).toEqual(["rejected", null])
  })

  it.each(["approve", "reject", "changes", "overdue"])("doesn't count when %s leads to a check", async (outcome) => {
    const { at, answer } = await begin({
      steps: [draft, { ...legal, deadline: { dueAfter: hour }, on: { [outcome]: "appeal" } }, manager],
      detours: [
        { key: "appeal", requires: manager.requires, on: { approve: "manager", reject: "again" } },
        { key: "again", requires: [...final.requires, ...legal.requires], on: { approve: "manager" } }
      ]
    })
    await answer(approve)
    expect([await at(), await answer(approve)]).toEqual(["legal", null])
  })

  it("doesn't count when an approval can lead back to the check", async () => {
    const again = { to: "draft", when: "overLimit", max: 1 } as const
    const { api, as, at, stepId, answer } = await begin(
      { steps: [draft, { ...legal, on: { approve: [again, "approved"] } }] },
      { conditions: { overLimit: () => true } }
    )
    await answer(approve)
    expect([await at(), await answer(approve)]).toEqual(["legal", null])
    await api.approve({ stepId: await stepId() }, as("lea"))
    expect([await at(), await answer(approve), await at()]).toEqual(["draft", "counted", "legal"])
  })

  it("doesn't count when approvals can lead from one detour back to another that asks the check", async () => {
    const { api, as, at, stepId, answer } = await begin({
      steps: [{ ...legal, on: { reject: "recheck" } }],
      detours: [
        { key: "recheck", requires: final.requires, on: { approve: "extra" } },
        { key: "extra", requires: manager.requires, on: { approve: [{ to: "recheck", max: 1 }, "legal"] } }
      ]
    })
    await api.reject({ stepId: await stepId() }, as("lea"))
    await answer(approve)
    expect([await at(), await answer(approve)]).toEqual(["extra", null])
  })

  it("counts at a later step, until someone there sends the run to a detour", async () => {
    const { api, as, at, stepId, answer } = await begin({
      steps: [manager, draft, { ...legal, on: { reject: "rework" } }],
      detours: [{ key: "rework", requires: [{ starter: true }], on: { approve: "draft" } }]
    })
    await api.approve({ stepId: await stepId() }, as("mia"))
    await answer(approve)
    expect([await at(), await answer(approve)]).toEqual(["legal", "counted"])
    await api.reject({ stepId: await stepId() }, as("lea"))
    expect([await at(), await answer(approve)]).toEqual(["rework", null])
  })

  it("counts for an answer at a detour, until someone sends the run back", async () => {
    const { api, as, at, stepId, answer } = await begin({
      steps: [
        { ...legal, on: { reject: "recheck" } },
        { ...manager, on: { changes: "legal" } }
      ],
      detours: [{ key: "recheck", requires: final.requires, on: { approve: "legal" } }]
    })
    await api.reject({ stepId: await stepId() }, as("lea"))
    await answer(approve)
    expect([await at(), await answer(approve)]).toEqual(["legal", "counted"])
    await api.approve({ stepId: await stepId() }, as("lea"))
    expect([await at(), await answer(approve)]).toEqual(["manager", "counted"])
    await api.requestChanges({ stepId: await stepId() }, as("mia"))
    expect([await at(), await answer(approve)]).toEqual(["legal", null])
  })

  it("counts at a detour only for the answer that sent the run back, and not when someone else did", async () => {
    const flow = {
      steps: [{ ...legal, on: { reject: "recheck" } }],
      detours: [
        {
          key: "recheck",
          requires: [...final.requires, ...manager.requires],
          on: { approve: "legal", reject: "legal" }
        }
      ]
    } as const
    const { api, as, at, stepId, answer } = await begin(flow)
    await api.reject({ stepId: await stepId() }, as("lea"))
    await answer(reject)
    expect([await at(), await answer(reject)]).toEqual(["legal", "counted"])
    await api.reject({ stepId: await stepId() }, as("lea"))
    await answer(approve)
    await api.reject({ stepId: await stepId() }, as("mia"))
    expect([await at(), await answer(approve)]).toEqual(["legal", null])
  })

  it("counts once the run has ended before the later step that asks the check", async () => {
    const { api, as, at, stepId, answer } = await begin({ steps: [draft, legal, final] })
    await answer(approve)
    await api.reject({ stepId: await stepId() }, as("lea"))
    expect([await at(), await answer(approve)]).toEqual(["rejected", "counted"])
  })

  it("counts after the record gets a new title, which changes nothing the check looked at", async () => {
    const { api, now, answer } = await begin({ steps: [draft, legal] })
    await answer(approve)
    await api.changed({ ...record, title: "Acme's new site" })
    expect((await now())?.title).toBe("Acme's new site")
    expect(await answer(approve)).toBe("counted")
  })

  it("counts for an answer that sent the run back past a step that didn't apply", async () => {
    const { api, as, at, stepId, answer } = await begin(
      {
        steps: [
          { key: "limit", requires: [{ group: "finance", when: "overLimit" }], on: { approve: "fix" } },
          { key: "final", requires: [{ check: "brand" }, { group: "legal" }], on: { reject: "limit" } }
        ],
        detours: [{ key: "fix", requires: [{ starter: true }], on: { approve: "final" } }]
      },
      { conditions: { overLimit: () => false } }
    )
    await api.approve({ stepId: await stepId() }, as("dana"))
    await answer(reject)
    expect([await at(), await answer(reject)]).toEqual(["fix", "counted"])
  })

  it("counts when the run goes back, but not as far as the check's step", async () => {
    const { api, as, at, stepId, answer } = await begin({
      steps: [draft, legal, { ...manager, on: { changes: "legal" } }]
    })
    await answer(approve)
    await api.approve({ stepId: await stepId() }, as("lea"))
    await api.requestChanges({ stepId: await stepId() }, as("mia"))
    expect([await at(), await answer(approve)]).toEqual(["legal", "counted"])
  })

  it("counts for the answer that sent the run back, until someone else does or its step opens again", async () => {
    const flow = {
      steps: [legal, { ...manager, on: { reject: "legal" } }, { ...final, on: { reject: "declined" } }],
      detours: [{ key: "declined", requires: [{ starter: true }], on: { approve: "legal" } }]
    } as const
    const { api, as, at, stepId, answer } = await begin(flow)
    const approveAs = async (...people: UserId[]) => {
      for (const person of people) {
        await api.approve({ stepId: await stepId() }, as(person))
      }
    }
    await approveAs("lea", "mia")
    await answer(reject)
    expect([await at(), await answer(reject)]).toEqual(["declined", "counted"])
    await approveAs("dana", "lea")
    expect([await at(), await answer(reject)]).toEqual(["manager", "counted"])
    await api.reject({ stepId: await stepId() }, as("mia"))
    expect([await at(), await answer(reject)]).toEqual(["legal", null])
    await approveAs("lea", "mia")
    expect([await at(), await answer(approve), await at()]).toEqual(["final", "counted", "approved"])
  })
})

describe("retract for a check", () => {
  it("waits on the check again", async () => {
    const { api, as, stepId, now, events } = await atBrand()
    const input = { stepId, check: "brand" } as const
    await api.respond({ ...input, decision: "approve" })
    expect((await api.list({ check: "brand" })).runs).toEqual([])
    const { run } = await api.retract(input)
    expect(run.step).toMatchObject({ responses: [], waitingOn: { checks: ["brand"] } })
    expect((await api.list({ check: "brand" })).runs).toHaveLength(1)
    expect(events("response.retracted")).toMatchObject([{ data: { response: { check: "brand", person: null } } }])
    await api.approve({ stepId }, as("lea"))
    expect((await now())?.step?.key).toBe("brand")
  })

  it("changes nothing without an answer, and is refused once the step has ended", async () => {
    const { api, as, runId, stepId } = await atBrand()
    const input = { stepId, check: "brand" } as const
    const before = (await api.history({ id: runId })).entries.length
    await api.retract(input)
    expect((await api.history({ id: runId })).entries).toHaveLength(before)
    await api.respond({ ...input, decision: "approve" })
    await api.approve({ stepId }, as("lea"))
    expect(await refusal(api.retract(input))).toMatchObject({ code: "CONFLICT" })
  })

  it("leaves what people said alone, and tells the hook which it is", async () => {
    const asked: unknown[] = []
    const { api, as, stepId, now } = await atBrand({
      hooks: {
        before: {
          retract: ({ input }) => {
            asked.push(input)
            return input
          }
        }
      }
    })
    await api.respond({ stepId, check: "brand", decision: "approve" })
    await api.retract({ stepId, check: "brand" })
    await api.approve({ stepId }, as("lea"))
    await api.retract({ stepId }, as("lea"))
    expect(asked).toEqual([{ stepId, check: "brand" }, { stepId }])
    expect((await now())?.step?.responses).toEqual([])
  })
})

describe("an address for one step", () => {
  async function withAddress() {
    const app = await atBrand({ baseUrl: "https://app.test" })
    const url = await app.api.respondUrl({ stepId: app.stepId, check: "brand" })
    const send = async (body: unknown) =>
      app.app.handler(new Request(url, { method: "POST", body: JSON.stringify(body) }))
    return { ...app, url, send }
  }

  it("is all it takes to respond, once", async () => {
    const { send, url, now } = await withAddress()
    expect(url).toMatch(/^https:\/\/app\.test\/api\/apps\/workflows\/respond\/[\w-]{43}$/)
    const response = await send({ decision: "approve", note: "All 212 tests passed." })
    expect([response.status, await response.json()]).toEqual([200, { ok: true }])
    expect((await now())?.step?.responses).toMatchObject([
      { person: null, check: "brand", decision: "approve", note: "All 212 tests passed." }
    ])
  })

  it("answers a repeat with 200, and a change of mind after the step with 409", async () => {
    const { send, path } = await withAddress()
    const statuses: number[] = []
    for (const decision of ["reject", "reject", "approve"]) {
      statuses.push((await send({ decision })).status)
    }
    expect(statuses).toEqual([200, 200, 409])
    expect(await path()).toBe("designer approved > brand rejected > designer open > running")
  })

  it("isn't in any event, or in what an admin sees", async () => {
    const { api, as, runId, url, delivered } = await withAddress()
    const code = url.split("/").at(-1) ?? ""
    const seen = [delivered, await api.get(record, as("ada")), await api.history({ id: runId }, as("ada"))]
    expect(JSON.stringify(seen)).not.toContain(code)
  })

  it("is unknown when it's wrong, and does nothing for a scanner that opens it", async () => {
    const { app, url, now } = await withAddress()
    const wrong = new Request(`https://app.test/api/apps/workflows/respond/${"a".repeat(43)}`, {
      method: "POST",
      body: JSON.stringify({ decision: "approve" })
    })
    expect((await app.handler(wrong)).status).toBe(404)
    expect((await app.handler(new Request(url))).status).toBe(405)
    expect((await now())?.step?.responses).toEqual([])
  })

  it("follows the app's own path, and needs its address", async () => {
    const { api, stepId } = await atBrand({ baseUrl: "https://app.test/", path: "/approvals/" })
    expect(await api.respondUrl({ stepId, check: "brand" })).toMatch(
      /^https:\/\/app\.test\/approvals\/respond\/[\w-]+$/
    )
    const without = await atBrand()
    await expect(without.api.respondUrl({ stepId: without.stepId, check: "brand" })).rejects.toThrow("`baseUrl`")
  })
})

describe("a check's token", () => {
  const checks = { brand: { name: "Brand check", token }, payment: { name: "Payment" } }
  const body = { ...record, version: "v1", decision: "approve" } as const
  const authorization = `Bearer ${token}`

  it("lets a program respond by naming the record", async () => {
    const { post, now } = await atBrand({ checks })
    const response = await post("checks/brand", body, { authorization })
    expect([response.status, await response.json()]).toEqual([200, { ok: true }])
    expect((await now())?.step?.responses).toMatchObject([{ check: "brand", person: null }])
    expect((await post("checks/brand", body, { authorization })).status).toBe(200)
  })

  it("is refused when it's wrong, missing or for a check without one", async () => {
    const { post, now, identity } = await atBrand({ checks })
    const responses = await Promise.all([
      post("checks/brand", body, { authorization: `${authorization}x` }),
      post("checks/brand", body, { authorization: token }),
      post("checks/brand", body, identity.headers("ada")),
      post("checks/payment", body, { authorization }),
      post("checks/toString", body, { authorization })
    ])
    expect(responses.map(({ status }) => status)).toEqual([401, 401, 401, 401, 401])
    expect((await now())?.step?.responses).toEqual([])
  })

  it.each<[string, object]>([
    ["no version, when the run has one", { ...record, decision: "approve" }],
    ["no decision", { ...record, version: "v1" }],
    ["a decision only a person makes", { ...body, decision: "abstain" }],
    ["an unknown kind of record", { ...body, subjectType: "nope" }],
    ["too much data", { ...body, data: { log: "x".repeat(5000) } }],
    ["a body that's far too large", { ...body, note: "x".repeat(40_000) }]
  ])("answers %s with 400", async (_what, sent) => {
    const { post, now } = await atBrand({ checks })
    const response = await post("checks/brand", sent, { authorization })
    expect([response.status, await response.json()]).toMatchObject([400, { error: { code: "INVALID_INPUT" } }])
    expect((await now())?.step?.responses).toEqual([])
  })

  it("answers a body that isn't JSON with 400", async () => {
    const { app } = await atBrand({ checks })
    const request = new Request("https://app.test/api/apps/workflows/checks/brand", {
      method: "POST",
      headers: { authorization },
      body: "decision=approve"
    })
    expect((await app.handler(request)).status).toBe(400)
  })

  it("stops reading a body that never ends", async () => {
    const { app } = await atBrand({ checks })
    const endless = new ReadableStream<Uint8Array>({
      pull: (controller) => controller.enqueue(new Uint8Array(1024).fill(32))
    })
    // Node needs `duplex` for a streamed body, and the types leave it out.
    const sent = { method: "POST", headers: { authorization }, body: endless, duplex: "half" }
    const response = await app.handler(new Request("https://app.test/api/apps/workflows/checks/brand", sent))
    expect([response.status, await response.json()]).toMatchObject([400, { error: { message: "Send at most 32 KB." } }])
  })

  it("answers 409 for an old version or a step that isn't open yet, so the program can try again", async () => {
    const { post } = await atBrand({ checks })
    expect((await post("checks/brand", { ...body, version: "v0" }, { authorization })).status).toBe(409)
    const early = setup({ review }, { checks })
    await early.api.start({ ...record, version: "v1" }, early.as("dana"))
    expect((await early.post("checks/brand", body, { authorization })).status).toBe(409)
  })

  it("answers 409 to a repeat once someone else has sent the run back, so the program tries again", async () => {
    const { api, as, post, stepId } = await atBrand({ checks })
    expect((await post("checks/brand", body, { authorization })).status).toBe(200)
    await api.reject({ stepId }, as("lea"))
    expect((await post("checks/brand", body, { authorization })).status).toBe(409)
  })

  it("names nobody, even with someone's sign-in on the request", async () => {
    const authors: unknown[] = []
    const { post, identity, events } = await atBrand({
      checks,
      hooks: {
        before: {
          respond: ({ input, actor, author }) => {
            authors.push(actor, author)
            return input
          }
        }
      }
    })
    await post("checks/brand", body, { ...identity.headers("lea"), authorization })
    expect(authors).toEqual([null, null])
    expect(events("response.recorded").at(-1)).toMatchObject({ actor: null, author: null })
  })

  it("must be long enough", () => {
    expect(() => setup({ review }, { checks: { brand: { name: "Brand check", token: "short" } } })).toThrow(
      `The "brand" check's token must be at least 32 characters.`
    )
  })
})

describe("the app's own address", () => {
  it.each([{ baseUrl: "https://app.test/apps" }, { path: "/" }, { path: "/a b" }])("refuses %j", (extra) => {
    expect(() => setup({ review }, extra)).toThrow("must be")
  })
})

describe("a check beside a closed vote", () => {
  it("says what it found, in events, reads and history, and still names no voter", async () => {
    const flow = {
      name: "Application",
      steps: [
        {
          key: "both",
          requires: [{ group: "committee", vote: { closed: true } }, { check: "brand" }],
          on: { reject: "rejected" }
        }
      ]
    } as const satisfies Flow
    const { api, as, given, events, delivered } = setup({ review: flow })
    given.groups.committee = [{ userId: "cal" }, { userId: "cam" }, { userId: "lou" }]
    const started = await api.start(record, as("dana"))
    delivered.splice(0)
    const stepId = stepOf(started)
    await api.approve({ stepId, note: "Aye." }, as("cal"))
    await api.respond({ stepId, check: "brand", decision: "approve", note: "No old logos." })
    expect(events("response.recorded")).toMatchObject([
      { data: { response: { check: "brand", note: "No old logos." } } }
    ])
    const { run } = await api.get(record, as("dana"))
    expect(run?.step?.responses).toMatchObject([{ check: "brand", note: "No old logos." }])
    // Whether the check is all it waits on would say how the vote is going.
    expect(run?.step?.waitingOn).toBeNull()
    const { entries } = await api.history({ id: started.run.id }, as("dana"))
    expect(entries.flatMap(({ response }) => response?.note ?? [])).toEqual(["No old logos."])
    await api.retract({ stepId, check: "brand" })
    expect(events("response.retracted")).toHaveLength(1)
    expect(JSON.stringify([delivered, run, entries])).not.toMatch(/"cal"|Aye\./)
  })
})

describe("a check nobody answers", () => {
  it("can still be answered after a deadline that leaves its step open", async () => {
    const flow = { name: "Brand", steps: [{ ...only.steps[0], deadline: { dueAfter: day } }] } as const satisfies Flow
    const { api, as, after, events } = setup({ review: flow })
    const stepId = stepOf(await api.start(record, as("dana")))
    await after(day)
    expect(events("step.overdue")).toMatchObject([{ data: { step: { checks: ["brand"] } } }])
    expect(await api.respond({ stepId, check: "brand", decision: "approve" })).toMatchObject({ state: "approved" })
  })

  it("never shows a client what it found", async () => {
    const flow = {
      name: "Review",
      steps: [
        { key: "brand", requires: [{ check: "brand" }] },
        { key: "client", requires: [{ chosen: "client" }] }
      ]
    } as const satisfies Flow
    const { api } = setup({ review: flow })
    const stepId = stepOf(await api.start({ ...record, approvers: { client: [sam] } }))
    await api.respond({ stepId, check: "brand", decision: "approve", note: "Two old logos." })
    const link = { ...design, canApprove: true, person: { ...sam, id: sam.email } }
    const { run } = await api.get(record, { request: visit([link]) })
    expect(run?.steps.map(({ key }) => key)).toEqual(["client"])
    expect(JSON.stringify(run)).not.toContain("logos")
    const { run: done } = await api.approve({ stepId: stepOf({ run }) }, { author: named(sam) })
    expect(done.state).toBe("approved")
  })
})
