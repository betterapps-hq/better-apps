import { describe, expect, it } from "vite-plus/test"
import { flows, linkFor, refusal, sam, setup, stepOf, type UserId } from "../test/app.js"
import type { Flow, WorkflowsOptions } from "./index.js"

const record = { subjectType: "design", subjectId: "acme-site", flow: "review" } as const
const review = {
  name: "Review",
  steps: [
    { key: "legal", requires: [{ group: "legal" }] },
    { key: "publish", requires: [{ role: "account-manager" }] }
  ]
} as const satisfies Flow

describe("history", () => {
  it("has everything that happened, the latest first, with who did it", async () => {
    const { api, as } = setup({ review })
    const started = await api.start(record, as("dana"))
    const next = await api.respond({ decision: "approve", stepId: stepOf(started), note: "Clear." }, as("lea"))
    await api.respond({ decision: "reject", stepId: stepOf(next), note: "Not now." }, as("mia"))
    const { entries, cursor } = await api.history({ runId: started.run?.id ?? "" }, as("dana"))
    expect(
      entries.map(({ type, step, person, response }) => [type, step?.key, person?.userId, response?.note])
    ).toEqual([
      ["run.rejected", "publish", "mia", undefined],
      ["step.ended", "publish", "mia", undefined],
      ["response.recorded", "publish", "mia", "Not now."],
      ["step.opened", "publish", "lea", undefined],
      ["step.ended", "legal", "lea", undefined],
      ["response.recorded", "legal", "lea", "Clear."],
      ["step.opened", "legal", "dana", undefined],
      ["run.started", undefined, "dana", undefined]
    ])
    expect(entries[4]?.details).toEqual({ state: "approved", to: "publish" })
    expect(cursor).toBeNull()
  })

  it("comes in pages", async () => {
    const { api, as } = setup({ review })
    const started = await api.start(record, as("dana"))
    const id = started.run?.id ?? ""
    await api.respond({ decision: "approve", stepId: stepOf(started) }, as("lea"))
    const first = await api.history({ runId: id, limit: 3 }, as("dana"))
    const second = await api.history({ runId: id, limit: 3, cursor: first.cursor ?? "" }, as("dana"))
    expect([first, second].map(({ entries }) => entries.map(({ type }) => type))).toEqual([
      ["step.opened", "step.ended", "response.recorded"],
      ["step.opened", "run.started"]
    ])
    expect(second.cursor).toBeNull()
    expect(await refusal(api.history({ runId: id, cursor: "nothing" }, as("dana")))).toMatchObject({
      code: "INVALID_INPUT"
    })
  })

  it("is for those who see the whole run", async () => {
    const { api, as, from, given } = setup({ review })
    given.groups.legal = [sam]
    const { run } = await api.start(record, as("dana"))
    const id = run?.id ?? ""
    expect(await refusal(api.history({ runId: id }, from(linkFor("acme-site"))))).toMatchObject({ code: "FORBIDDEN" })
    expect(await refusal(api.history({ runId: id }, as("gus")))).toMatchObject({ code: "NOT_FOUND" })
    expect((await api.history({ runId: id })).entries).toHaveLength(2)
  })
})

describe("a closed vote", () => {
  const record = { subjectType: "application", subjectId: "hoa-fence", flow: "structure-application" } as const
  const voters = ["cal", "cam", "cat", "chi"] as const

  async function voting(extra: Partial<Omit<WorkflowsOptions, "flows">> = {}) {
    const app = setup(flows, extra)
    const { api, as } = app
    const started = await api.start(record, as("amy"))
    const view = await api.respond({ decision: "approve", stepId: stepOf(started) }, as("stan"))
    app.delivered.splice(0)
    return { ...app, id: view.run?.id ?? "", stepId: stepOf(view) }
  }

  const naming = (value: unknown, people: readonly string[] = voters) =>
    people.filter((person) => JSON.stringify(value).includes(`"${person}"`))

  it("never says who voted, in an event, a read or the history, even when a vote is taken back", async () => {
    const { api, as, id, stepId, delivered } = await voting()
    await api.respond({ decision: "reject", stepId, note: "Too tall." }, as("cal"))
    await api.retract({ stepId }, as("cal"))
    for (const voter of voters) {
      await api.respond({ decision: "approve", stepId, note: "Fine." }, as(voter))
    }
    // The committee's names are on the step that opened before, and nothing since names one.
    expect(naming(delivered)).toEqual([])
    expect(JSON.stringify(delivered)).not.toMatch(/Too tall|Fine\./)
    expect(delivered.map(({ type, actor, author }) => [type, actor, author])).toEqual([
      ["step.ended", null, null],
      ["step.opened", null, null]
    ])
    expect(delivered[0]?.data).toMatchObject({
      votes: [{ requirement: "committee", approved: 4, rejected: 0, abstained: 0 }]
    })
    for (const viewer of [as("stan"), as("amy"), as("cora"), undefined]) {
      const { run } = await api.getLatest(record, viewer)
      const { entries } = await api.history({ runId: id }, viewer)
      expect(naming([run, entries])).toEqual([])
      expect(run?.steps[1]?.votes).toEqual([{ requirement: "committee", approved: 4, rejected: 0, abstained: 0 }])
    }
  })

  it("says only that it's open until it ends", async () => {
    const { api, as, stepId } = await voting()
    await api.respond({ decision: "approve", stepId }, as("cal"))
    const { run } = await api.getLatest(record, as("amy"))
    expect(run?.step).toMatchObject({ key: "committee", waitingOn: null, responses: [], votes: [] })
    // An admin can chase whoever hasn't voted, without seeing how the others did.
    const managed = await api.getLatest(record, as("stan"))
    expect(managed.run?.step?.waitingOn?.people).toHaveLength(6)
    expect(managed.run?.step?.responses).toEqual([])
  })

  it("shows voters their own vote, and everyone's to those `canSeeVotes` allows", async () => {
    const { api, as, id, stepId } = await voting({ canSeeVotes: ({ actor }) => actor.userId === "stan" })
    await api.respond({ decision: "approve", stepId, note: "Mine." }, as("cal"))
    await api.respond({ decision: "reject", stepId, note: "Theirs." }, as("cam"))
    const read = async (userId: UserId) => {
      const [{ run }, { entries }] = await Promise.all([
        api.getLatest(record, as(userId)),
        api.history({ runId: id }, as(userId))
      ])
      return [
        run?.step?.responses.map(({ note }) => note),
        entries.flatMap(({ type, response }) => (type === "response.recorded" && response?.note ? response.note : []))
      ]
    }
    expect(await read("cal")).toEqual([["Mine."], ["Mine."]])
    expect(await read("stan")).toEqual([
      ["Mine.", "Theirs."],
      ["Theirs.", "Mine."]
    ])
    expect(await read("cat")).toEqual([[], []])
  })

  it("doesn't show that a page of history left something out", async () => {
    const { api, as, id, stepId } = await voting()
    for (const voter of voters.slice(0, 3)) {
      await api.respond({ decision: "approve", stepId }, as(voter))
    }
    const first = await api.history({ runId: id, limit: 1 }, as("amy"))
    expect(first.entries.map(({ type, step }) => [type, step?.key])).toEqual([["step.opened", "committee"]])
    const { entries } = await api.history({ runId: id, cursor: first.cursor ?? "", limit: 1 }, as("amy"))
    expect(entries.map(({ type }) => type)).toEqual(["step.ended"])
  })
})

describe("a step with a closed vote and a review", () => {
  const mixed = {
    name: "Mixed",
    steps: [
      {
        key: "both",
        requires: [{ group: "committee", vote: { closed: true } }, { group: "legal" }],
        on: { changes: "starter" }
      }
    ]
  } as const satisfies Flow
  const mixedRecord = { ...record, flow: "mixed" } as const

  async function opened() {
    const app = setup({ mixed })
    // Lou reviews it, and votes too.
    app.given.groups.committee = [{ userId: "cal" }, { userId: "cam" }, { userId: "lou" }]
    const started = await app.api.start(mixedRecord, app.as("dana"))
    app.delivered.splice(0)
    return { ...app, stepId: stepOf(started), id: started.run?.id ?? "" }
  }

  it("tells whoever started it which changes a reviewer wants, and still names no voter", async () => {
    const { api, as, id, stepId, events, delivered } = await opened()
    await api.respond({ decision: "approve", stepId, note: "Aye." }, as("cal"))
    await api.respond({ decision: "changes", stepId, note: "Move the logo." }, as("lea"))
    expect(events("response.recorded")).toMatchObject([
      { author: { userId: "lea" }, data: { response: { person: { userId: "lea" }, note: "Move the logo." } } }
    ])
    const { run } = await api.getLatest(mixedRecord, as("dana"))
    expect(run?.steps[0]?.responses).toMatchObject([{ person: { userId: "lea" }, note: "Move the logo." }])
    const { entries } = await api.history({ runId: id }, as("dana"))
    expect(entries.flatMap(({ response }) => response?.note ?? [])).toEqual(["Move the logo."])
    expect(JSON.stringify([delivered, run, entries])).not.toMatch(/"cal"|Aye\./)
  })

  it("shows a review that's taken back, and never a vote that is", async () => {
    const { api, as, stepId, events } = await opened()
    for (const userId of ["lea", "cal"] as const) {
      await api.respond({ decision: "approve", stepId }, as(userId))
      await api.retract({ stepId }, as(userId))
    }
    expect(events().map(({ type, author }) => [type, author])).toEqual([
      ["response.recorded", { type: "user", userId: "lea" }],
      ["response.retracted", { type: "user", userId: "lea" }]
    ])
  })

  it("keeps an answer that is also a vote private, and not a request for changes, which can't be one", async () => {
    const voted = await opened()
    await voted.api.respond({ decision: "approve", stepId: voted.stepId, note: "Aye." }, voted.as("lou"))
    expect(voted.events()).toEqual([])
    expect((await voted.api.getLatest(mixedRecord, voted.as("dana"))).run?.step?.responses).toEqual([])
    const asked = await opened()
    await asked.api.respond({ decision: "changes", stepId: asked.stepId, note: "Crop it." }, asked.as("lou"))
    expect(asked.events("response.recorded")).toMatchObject([{ data: { response: { note: "Crop it." } } }])
  })
})
