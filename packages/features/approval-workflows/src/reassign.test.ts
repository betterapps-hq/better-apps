import { describe, expect, it } from "vite-plus/test"
import { linkFor, pathOf, refusal, sam, setup, stepOf, stopTheClock } from "../test/app.js"
import type { Flow } from "./index.js"

stopTheClock()

const record = { subjectType: "design", subjectId: "acme-site", flow: "review" } as const
const both = {
  name: "Review",
  steps: [
    { key: "legal", requires: [{ people: [{ userId: "lea" }, { userId: "lou" }], count: "all" }] },
    { key: "publish", requires: [{ group: "legal", key: "words" }, { chosen: "client" }, { check: "brand" }] }
  ]
} as const satisfies Flow
const lea = { userId: "lea" }
const lou = { userId: "lou" }
const mia = { userId: "mia" }

async function started() {
  const app = setup({ review: both })
  const view = await app.api.start({ ...record, approvers: { client: [sam] } }, app.as("dana"))
  return { ...app, stepId: stepOf(view), id: view.run.id }
}

/** The same run at its second step, which asks for several things. */
async function atPublish() {
  const app = await started()
  const { api, as, stepId } = app
  await api.respond({ decision: "approve", stepId }, as("lea"))
  const next = await api.respond({ decision: "approve", stepId }, as("lou"))
  return { ...app, stepId: stepOf(next) }
}

describe("reassign", () => {
  it("puts someone in another's place, says so, and counts only them", async () => {
    const { api, as, stepId, id, events } = await started()
    const { run } = await api.reassign({ stepId, from: lea, to: mia }, as("ada"))
    expect(run.step?.id).toBe(stepId)
    expect(events("assignment.removed")).toMatchObject([
      { author: { userId: "ada" }, data: { requirement: "people", person: { userId: "lea" }, reason: "reassigned" } }
    ])
    expect(events("assignment.added")).toMatchObject([
      { data: { step: { key: "legal" }, person: { userId: "mia" }, reason: "reassigned" } }
    ])
    expect((await api.inbox(undefined, as("lea"))).items).toEqual([])
    expect((await api.inbox(undefined, as("mia"))).items).toHaveLength(1)
    expect(await refusal(api.respond({ decision: "approve", stepId }, as("lea")))).toMatchObject({ code: "FORBIDDEN" })
    await api.respond({ decision: "approve", stepId }, as("lou"))
    const next = await api.respond({ decision: "approve", stepId }, as("mia"))
    expect(next.run.step?.key).toBe("publish")
    const { entries } = await api.history({ runId: id }, as("ada"))
    expect(
      entries
        .filter(({ type }) => type.startsWith("assignment."))
        .map(({ type, person, about, details }) => [type, person?.userId, about?.userId, details.requirement])
    ).toEqual([
      ["assignment.added", "ada", "mia", "people"],
      ["assignment.removed", "ada", "lea", "people"]
    ])
  })

  it("adds someone when it's in nobody's place", async () => {
    const { api, as, stepId } = await started()
    await api.reassign({ stepId, to: mia }, as("ada"))
    await api.respond({ decision: "approve", stepId }, as("lea"))
    const { run } = await api.respond({ decision: "approve", stepId }, as("lou"))
    expect(run.step?.key).toBe("legal")
    expect((await api.respond({ decision: "approve", stepId }, as("mia"))).run.step?.key).toBe("publish")
  })

  it("ends the step when everyone left has responded", async () => {
    const { api, as, stepId } = await started()
    await api.respond({ decision: "approve", stepId }, as("lea"))
    const { run } = await api.reassign({ stepId, from: lou, to: lea }, as("ada"))
    expect(pathOf({ run })).toBe("legal approved > publish open > running")
  })

  it("asks a person without an account, who responds through their link", async () => {
    const { api, as, from, stepId } = await atPublish()
    await api.reassign({ stepId, requirement: "words", from: lea, to: sam }, as("ada"))
    const link = from(linkFor("acme-site"))
    const { viewer: shown } = await api.getLatest(record, link)
    const { viewer } = await api.respond({ decision: "approve", stepId, author: shown.author ?? undefined }, link)
    expect(viewer.response?.decision).toBe("approve")
  })

  it("gives a step with nobody to ask someone, so it's no longer blocked", async () => {
    const { api, as, given, events } = setup({
      review: { name: "Review", steps: [{ key: "legal", requires: [{ group: "legal" }] }] }
    })
    given.groups.legal = []
    const view = await api.start(record, as("dana"))
    expect(view.run.blocked).toBe(true)
    const { run } = await api.reassign({ stepId: stepOf(view), to: lea }, as("ada"))
    expect(run).toMatchObject({ blocked: false, blockedBy: null, step: { state: "open" } })
    expect(events("run.unblocked")).toMatchObject([
      {
        author: { userId: "ada" },
        data: { run: { id: run.id, state: "running" }, step: { key: "legal", state: "open" } }
      }
    ])
    expect(events("run.approved")).toEqual([])
    expect((await api.respond({ decision: "approve", stepId: stepOf(view) }, as("lea"))).run.state).toBe("approved")
  })

  it("doesn't ask again for what someone has already said at the step", async () => {
    const { api, as, events } = setup({
      review: {
        name: "Review",
        steps: [{ key: "all", requires: [{ group: "legal" }, { chosen: "client", count: "all" }] }]
      }
    })
    const view = await api.start({ ...record, approvers: { client: [sam, mia] } }, as("dana"))
    const stepId = stepOf(view)
    await api.respond({ decision: "approve", stepId }, as("lea"))
    await api.reassign({ stepId, requirement: "client", from: sam, to: lea }, as("ada"))
    expect((await api.inbox(undefined, as("lea"))).items).toEqual([])
    await api.remind({ stepId }, as("ada"))
    expect(events("assignment.reminded")).toMatchObject([{ data: { step: { people: [{ userId: "mia" }] } } }])
    expect((await api.respond({ decision: "approve", stepId }, as("mia"))).run.state).toBe("approved")
  })

  it("changes nothing the second time", async () => {
    const { api, as, stepId, events } = await started()
    await api.reassign({ stepId, from: lea, to: mia }, as("ada"))
    await api.reassign({ stepId, from: lea, to: mia }, as("ada"))
    await api.reassign({ stepId, to: mia }, as("ada"))
    expect([events("assignment.added").length, events("assignment.removed").length]).toEqual([1, 1])
  })

  it("needs the requirement at a step that asks for several things, and takes no check", async () => {
    const { api, as, stepId } = await atPublish()
    expect(await refusal(api.reassign({ stepId, to: mia }, as("ada")))).toEqual({
      code: "INVALID_INPUT",
      message: 'This step asks for more than one thing. Name the `requirement`: "words", "client", "brand".'
    })
    for (const requirement of ["brand", "nothing"]) {
      const call = api.reassign({ stepId, requirement, to: mia }, as("ada"))
      expect(await refusal(call)).toMatchObject({ code: "INVALID_INPUT" })
    }
  })

  it("refuses a place nobody has, or that someone has already responded in", async () => {
    const { api, as, stepId } = await started()
    const from = (userId: string) => refusal(api.reassign({ stepId, from: { userId }, to: mia }, as("ada")))
    expect(await from("max")).toMatchObject({ code: "INVALID_INPUT" })
    await api.respond({ decision: "approve", stepId }, as("lea"))
    expect(await from("lea")).toMatchObject({ code: "CONFLICT" })
  })

  it("refuses someone whose response wouldn't count", async () => {
    const { api, as, stepId } = await started()
    const toStarter = api.reassign({ stepId, from: lea, to: { userId: "dana" } }, as("ada"))
    expect(await refusal(toStarter)).toMatchObject({ code: "INVALID_INPUT" })
    const separate = setup({ review: { ...both, separate: true } })
    const view = await separate.api.start({ ...record, approvers: { client: [sam] } }, separate.as("dana"))
    await separate.api.reassign({ stepId: stepOf(view), from: lou, to: mia }, separate.as("ada"))
    await separate.api.respond({ decision: "approve", stepId: stepOf(view) }, separate.as("lea"))
    const next = await separate.api.respond({ decision: "approve", stepId: stepOf(view) }, separate.as("mia"))
    const again = separate.api.reassign({ stepId: stepOf(next), requirement: "client", to: mia }, separate.as("ada"))
    expect(await refusal(again)).toMatchObject({ code: "INVALID_INPUT" })
  })

  it("is for the organization's admins, while the step is open", async () => {
    const { api, as, stepId } = await started()
    const by = (who: "dana" | "gus") => refusal(api.reassign({ stepId, to: mia }, as(who)))
    expect(await by("dana")).toMatchObject({ code: "FORBIDDEN" })
    expect(await by("gus")).toMatchObject({ code: "NOT_FOUND" })
    await api.respond({ decision: "reject", stepId }, as("lea"))
    expect(await refusal(api.reassign({ stepId, to: mia }, as("ada")))).toMatchObject({ code: "CLOSED" })
  })

  it("runs the app's hook, which can choose someone else", async () => {
    const app = setup(
      { review: both },
      { hooks: { before: { reassign: ({ input }) => ({ ...input, to: { userId: "max" } }) } } }
    )
    const view = await app.api.start({ ...record, approvers: { client: [sam] } }, app.as("dana"))
    await app.api.reassign({ stepId: stepOf(view), from: lea, to: mia }, app.as("ada"))
    expect(app.events("assignment.added")).toMatchObject([{ data: { person: { userId: "max" } } }])
  })
})
