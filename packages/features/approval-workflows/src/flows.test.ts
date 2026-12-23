import { describe, expect, it } from "vite-plus/test"
import { flows, linkFor, named, pathOf, sam, setup, stepOf, type UserId } from "../test/app.js"

// The spec's four flows, followed for real as far as people take them.

describe("a homeowners' association's application", () => {
  const record = { subjectType: "application", subjectId: "hoa-fence", flow: "structure-application" } as const

  async function toCommittee() {
    const app = setup(flows)
    const started = await app.api.start(record, app.as("amy"))
    const view = await app.api.approve({ stepId: stepOf(started) }, app.as("stan"))
    const vote = async (stepId: string, userId: UserId, action: "approve" | "reject" | "abstain") =>
      app.api[action]({ stepId }, app.as(userId))
    return { ...app, stepId: stepOf(view), vote }
  }

  it("is approved by staff, a majority of the committee and two of the board", async () => {
    const { api, as, stepId, vote } = await toCommittee()
    for (const userId of ["cal", "cam", "cat"] as const) {
      await vote(stepId, userId, "approve")
    }
    const board = await vote(stepId, "chi", "approve")
    expect(pathOf(board)).toBe("staff approved > committee approved > board open > running")
    await api.approve({ stepId: stepOf(board) }, as("bea"))
    const done = await api.approve({ stepId: stepOf(board) }, as("bo"))
    expect(pathOf(done)).toBe("staff approved > committee approved > board approved > approved")
    expect(await api.requireApproval(record)).toMatchObject({ state: "approved", name: "Structure application" })
  })

  it("passes over the board when nothing structural changes", async () => {
    const { given, stepId, vote } = await toCommittee()
    given.conditions.structural = false
    for (const userId of ["cal", "cam", "cat"] as const) {
      await vote(stepId, userId, "approve")
    }
    expect(pathOf(await vote(stepId, "chi", "approve"))).toBe(
      "staff approved > committee approved > board passedOver > approved"
    )
  })

  it("lets a rejected applicant appeal to the board", async () => {
    const { api, as, stepId, vote } = await toCommittee()
    for (const userId of ["cal", "cam", "cat"] as const) {
      await vote(stepId, userId, "reject")
    }
    await vote(stepId, "chi", "reject")
    const appeal = await api.get(record, as("amy"))
    expect(appeal.run?.step?.key).toBe("appeal")
    expect(appeal.viewer.canRespond).toBe(true)
    const hearing = await api.approve({ stepId: stepOf(appeal), note: "The fence is lower now." }, as("amy"))
    await api.approve({ stepId: stepOf(hearing) }, as("bea"))
    const done = await api.approve({ stepId: stepOf(hearing) }, as("ben"))
    expect(done.run).toMatchObject({ state: "approved", decidedAt: expect.any(Date) })
    expect(done.run?.steps.map(({ key, ledTo }) => [key, ledTo])).toEqual([
      ["staff", "committee"],
      ["committee", "appeal"],
      ["appeal", "hearing"],
      ["hearing", "approved"]
    ])
  })
})

describe("a booking", () => {
  const record = { subjectType: "booking", subjectId: "solo-1", flow: "host-approval" } as const

  it("goes back to a guest without an account, and is accepted once they've changed it", async () => {
    const { api, as, from } = setup(flows)
    const started = await api.start({ ...record, starter: sam })
    expect(started.run?.starter).toMatchObject({ userId: null, name: "Sam Client", email: "sam@client.test" })
    const back = await api.requestChanges({ stepId: stepOf(started), note: "Could you come at four?" }, as("hal"))
    expect(back.run?.step).toMatchObject({ key: "starter", name: "Waiting for the guest" })

    const guest = from(linkFor("solo-1", { subjectType: "booking" }))
    const seen = await api.get(record, guest)
    expect(seen.viewer.canRespond).toBe(true)
    const again = await api.approve({ stepId: stepOf(seen), author: shown(seen) }, guest)
    expect(again.run?.steps.map(({ key }) => key)).toEqual(["starter"])
    const host = await api.get(record, as("hal"))
    const done = await api.approve({ stepId: stepOf(host) }, as("hal"))
    expect(pathOf(done)).toBe("host changesRequested > starter approved > host approved > approved")
  })

  it("is blocked, and not accepted, when a place has no host", async () => {
    const { api, given, events } = setup(flows)
    given.groups.host = []
    const { run } = await api.start({ ...record, starter: sam })
    expect(run).toMatchObject({ state: "running", blocked: true, blockedBy: { requirements: ["host"] } })
    expect(run?.step?.dueAt).toBeNull()
    expect(events("run.blocked")).toMatchObject([{ data: { blockedBy: { requirements: ["host"] } } }])
  })
})

describe("an agency's design", () => {
  const { steps } = flows["design-approval"]
  // The brand check is a program's, so these follow the people around it.
  const flow = { ...flows["design-approval"], steps: [steps[0], steps[2], steps[3]] } as const
  const frame = (number: number) =>
    ({ subjectType: "design", subjectId: "acme-site", spot: `frame:${number}`, flow: "design-approval" }) as const

  it("sends only the frame the client wants changed back to its designer", async () => {
    const { api, as } = setup({ "design-approval": flow })
    const { batch, results } = await api.startMany(
      { runs: [1, 2, 3].map((number) => ({ ...frame(number), approvers: { client: [sam] } })) },
      as("dana")
    )
    expect(results.map(({ ok }) => ok)).toEqual([true, true, true])
    const client = { author: named(sam) }
    for (const number of [1, 2, 3]) {
      const ready = await api.approve({ stepId: stepOf(await api.get(frame(number), as("dana"))) }, as("dana"))
      expect(ready.run?.batch).toBe(batch)
      await api.approve({ stepId: stepOf(ready) }, as("lea"))
      const call = number === 2 ? api.requestChanges : api.approve
      await call({ stepId: stepOf(ready), note: "The logo is too small." }, client)
    }
    const { runs } = await api.list({ subjectType: "design", subjectId: "acme-site" }, as("dana"))
    const byFrame = Object.fromEntries(runs.map(({ run }) => [run?.spot, run?.step?.key]))
    expect(byFrame).toEqual({ "frame:1": "publish", "frame:2": "designer", "frame:3": "publish" })
  })
})

function shown({ viewer: { author } }: { viewer: { author: { type: string; id?: string | undefined } | null } }) {
  return { type: "external" as const, id: author?.id ?? "" }
}
