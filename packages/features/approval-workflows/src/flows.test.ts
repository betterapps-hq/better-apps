import { describe, expect, it } from "vite-plus/test"
import {
  day,
  flows,
  linkFor,
  named,
  pathOf,
  refusal,
  sam,
  setup,
  stepOf,
  stopTheClock,
  type UserId
} from "../test/app.js"

// The spec's four flows, followed for real as far as people and time take them.
stopTheClock()

describe("a homeowners' association's application", () => {
  const record = { subjectType: "application", subjectId: "hoa-fence", flow: "structure-application" } as const

  async function toCommittee() {
    const app = setup(flows)
    const started = await app.api.start(record, app.as("amy"))
    const view = await app.api.respond({ decision: "approve", stepId: stepOf(started) }, app.as("stan"))
    const vote = async (stepId: string, userId: UserId, decision: "approve" | "reject" | "abstain") =>
      app.api.respond({ decision, stepId }, app.as(userId))
    return { ...app, stepId: stepOf(view), vote }
  }

  it("is approved by staff, a majority of the committee and two of the board", async () => {
    const { api, as, stepId, vote } = await toCommittee()
    for (const userId of ["cal", "cam", "cat"] as const) {
      await vote(stepId, userId, "approve")
    }
    const board = await vote(stepId, "chi", "approve")
    expect(pathOf(board)).toBe("staff approved > committee approved > board open > running")
    await api.respond({ decision: "approve", stepId: stepOf(board) }, as("bea"))
    const done = await api.respond({ decision: "approve", stepId: stepOf(board) }, as("bo"))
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
    const appeal = await api.getLatest(record, as("amy"))
    expect(appeal.run?.step?.key).toBe("appeal")
    expect(appeal.viewer.canRespond).toBe(true)
    const hearing = await api.respond(
      { decision: "approve", stepId: stepOf(appeal), note: "The fence is lower now." },
      as("amy")
    )
    await api.respond({ decision: "approve", stepId: stepOf(hearing) }, as("bea"))
    const done = await api.respond({ decision: "approve", stepId: stepOf(hearing) }, as("ben"))
    expect(done.run).toMatchObject({ state: "approved", decidedAt: expect.any(Date) })
    expect(done.run?.steps.map(({ key, ledTo }) => [key, ledTo])).toEqual([
      ["staff", "committee"],
      ["committee", "appeal"],
      ["appeal", "hearing"],
      ["hearing", "approved"]
    ])
  })
})

describe("a homeowners' association's deadlines", () => {
  const record = { subjectType: "application", subjectId: "hoa-fence", flow: "structure-application" } as const

  async function voting(votes: Partial<Record<UserId, "approve" | "reject" | "abstain">>) {
    const app = setup(flows)
    const { api, as } = app
    const started = await api.start(record, as("amy"))
    const stepId = stepOf(await api.respond({ decision: "approve", stepId: stepOf(started) }, as("stan")))
    for (const [userId, decision] of Object.entries(votes)) {
      await api.respond({ decision, stepId }, as(userId as UserId))
    }
    return { ...app, path: async () => pathOf(await api.getLatest(record, as("stan"))) }
  }

  it("votes again without a quorum, and asks the board when that falls short too", async () => {
    const { after, api, as, path } = await voting({ cal: "approve", cam: "approve", cat: "reject" })
    await after(14 * day - 1)
    expect(await path()).toBe("staff approved > committee open > running")
    await after(1)
    expect(await path()).toBe("staff approved > committee overdue > committee open > running")
    await after(14 * day)
    expect(await path()).toBe("staff approved > committee overdue > committee overdue > hearing open > running")
    const stepId = stepOf(await api.getLatest(record, as("stan")))
    await api.respond({ decision: "approve", stepId }, as("bea"))
    expect((await api.respond({ decision: "approve", stepId }, as("bo"))).run?.state).toBe("approved")
  })

  it("counts more for than against once enough of those left have voted", async () => {
    const { after, path, events } = await voting({
      cal: "approve",
      cam: "approve",
      cat: "reject",
      chi: "abstain",
      cody: "abstain",
      cora: "abstain"
    })
    expect(await path()).toBe("staff approved > committee open > running")
    await after(14 * day)
    expect(await path()).toBe("staff approved > committee approved > board open > running")
    const [, ended] = events("step.ended")
    expect(ended).toMatchObject({
      actor: null,
      author: null,
      data: { to: "board", votes: [{ approved: 2, rejected: 1, abstained: 3 }] }
    })
  })

  it("loses a tie, and rejects an applicant who doesn't appeal in two weeks", async () => {
    const { after, path } = await voting({ cal: "approve", cam: "approve", cat: "reject", chi: "reject" })
    await after(14 * day)
    expect(await path()).toBe("staff approved > committee rejected > appeal open > running")
    await after(14 * day)
    expect(await path()).toBe("staff approved > committee rejected > appeal overdue > rejected")
  })
})

describe("a booking", () => {
  const record = { subjectType: "booking", subjectId: "solo-1", flow: "host-approval" } as const

  it("goes back to a guest without an account, and is accepted once they've changed it", async () => {
    const { api, as, from } = setup(flows)
    const started = await api.start({ ...record, starter: sam })
    expect(started.run?.starter).toMatchObject({ userId: null, name: "Sam Client", email: "sam@client.test" })
    const back = await api.respond(
      { decision: "changes", stepId: stepOf(started), note: "Could you come at four?" },
      as("hal")
    )
    expect(back.run?.step).toMatchObject({ key: "starter", name: "Waiting for the guest" })

    const guest = from(linkFor("solo-1", { subjectType: "booking" }))
    const seen = await api.getLatest(record, guest)
    expect(seen.viewer.canRespond).toBe(true)
    const again = await api.respond(
      { decision: "approve", stepId: stepOf(seen), author: seen.viewer.author ?? undefined },
      guest
    )
    expect(again.run?.steps.map(({ key }) => key)).toEqual(["starter"])
    const host = await api.getLatest(record, as("hal"))
    const done = await api.respond({ decision: "approve", stepId: stepOf(host) }, as("hal"))
    expect(pathOf(done)).toBe("host changesRequested > starter approved > host approved > approved")
  })

  it("is accepted when its host doesn't answer within a day", async () => {
    const { api, after, events } = setup(flows)
    await api.start({ ...record, starter: sam })
    await after(day - 1)
    expect(await refusalCode(api.requireApproval(record))).toBe("NOT_APPROVED")
    await after(1)
    expect(await api.requireApproval(record)).toMatchObject({ state: "approved" })
    expect(events("run.approved")).toMatchObject([
      { data: { step: { key: "host", state: "overdue" }, response: null } }
    ])
  })

  it("is rejected when the guest doesn't change it within two days", async () => {
    const { api, as, after } = setup(flows)
    const started = await api.start({ ...record, starter: sam })
    await api.respond({ decision: "changes", stepId: stepOf(started) }, as("hal"))
    await after(day)
    expect((await api.getLatest(record, as("hal"))).run?.state).toBe("running")
    await after(day)
    expect(pathOf(await api.getLatest(record, as("hal")))).toBe("host changesRequested > starter overdue > rejected")
  })

  it("is blocked, and never accepted by silence, when a place has no host", async () => {
    const { api, given, events, after } = setup(flows)
    given.groups.host = []
    const { run } = await api.start({ ...record, starter: sam })
    await after(30 * day)
    expect((await api.status(record)).latest?.state).toBe("running")
    expect(run).toMatchObject({ state: "running", blocked: true, blockedBy: { requirements: ["host"] } })
    expect(run?.step?.dueAt).toBeNull()
    expect(events("run.blocked")).toMatchObject([{ data: { blockedBy: { requirements: ["host"] } } }])
  })
})

describe("an agency's design", () => {
  const frame = (number: number) =>
    ({ subjectType: "design", subjectId: "acme-site", spot: `frame:${number}`, flow: "design-approval" }) as const
  const client = { author: named(sam) }

  /** An app whose brand check approves whatever a step asks it about, as a queue's job would. */
  function agency() {
    const app = setup(flows)
    const { api, as } = app
    const signOff = async (stepId: string) => {
      const { run } = await api.respond({ decision: "approve", stepId }, as("dana"))
      return api.respondForCheck({ stepId: stepOf({ run }), check: "brand", decision: "approve" })
    }
    return { ...app, signOff }
  }

  it("goes through its brand check, both reviews and the account manager", async () => {
    const { api, as, signOff } = agency()
    const started = await api.start({ ...frame(1), version: "rev_8", approvers: { client: [sam] } }, as("dana"))
    const stepId = stepOf({ run: await signOff(stepOf(started)) })
    await api.respond({ decision: "approve", stepId }, as("lea"))
    const { run } = await api.respond({ decision: "approve", stepId }, client)
    expect((await api.respond({ decision: "approve", stepId: stepOf({ run }) }, as("mia"))).run.state).toBe("approved")
    expect(await api.requireApproval({ ...frame(1), version: "rev_8" })).toMatchObject({ version: "rev_8" })
    expect(await refusalCode(api.requireApproval({ ...frame(1), version: "rev_9" }))).toBe("NOT_APPROVED")
  })

  it("is rejected when its brand check fails a fourth time, counting from the last review", async () => {
    const { api, as } = agency()
    const fail = async (stepId: string) => {
      const { run } = await api.respond({ decision: "approve", stepId }, as("dana"))
      return api.respondForCheck({ stepId: stepOf({ run }), check: "brand", decision: "reject" })
    }
    let { run } = await api.start({ ...frame(1), approvers: { client: [sam] } }, as("dana"))
    const states: (string | undefined)[] = []
    for (let tries = 1; tries <= 4; tries += 1) {
      const failed = await fail(stepOf({ run }))
      states.push(failed?.step?.key ?? failed?.state)
      run = failed ?? run
    }
    expect(states).toEqual(["designer", "designer", "designer", "rejected"])
  })

  // Over a hundred calls, which can take longer than the usual limit on a busy computer.
  it("sends only the frame the client wants changed back to its designer", async () => {
    const { api, as, signOff } = agency()
    const numbers = Array.from({ length: 25 }, (_, index) => index + 1)
    const { batch, results } = await api.startMany(
      { runs: numbers.map((number) => ({ ...frame(number), approvers: { client: [sam] } })) },
      as("dana")
    )
    const steps = results.map((result) => (result.ok ? stepOf(result) : result.error.message))
    const ready: string[] = []
    for (const stepId of steps) {
      const run = await signOff(stepId)
      expect(run?.batch).toBe(batch)
      ready.push(stepOf({ run }))
    }
    expect((await api.approveMany({ stepIds: ready }, as("lea"))).results.every(({ ok }) => ok)).toBe(true)
    const [, second = "", ...others] = ready
    await api.respond({ decision: "changes", stepId: second, note: "The logo is too small." }, client)
    await api.approveMany({ stepIds: [ready[0] ?? "", ...others] }, client)
    const latest = await api.list({ ...frame(1), spot: undefined, latest: true, limit: 50 }, as("dana"))
    const places = latest.runs.map(({ run }) => [run.spot, run.step?.key])
    expect(places).toHaveLength(25)
    expect(places.filter(([, key]) => key !== "publish")).toEqual([["frame:2", "designer"]])
  })
})

describe("an invoice", () => {
  const record = { subjectType: "invoice", subjectId: "acme-inv-1", flow: "invoice-payment" } as const

  async function toPayment() {
    const app = setup(flows)
    const { api, as } = app
    const started = await api.start(record, as("dana"))
    const managed = await api.respond({ decision: "approve", stepId: stepOf(started) }, as("meg"))
    const { run } = await api.respond({ decision: "approve", stepId: stepOf(managed) }, as("mia"))
    return { ...app, stepId: stepOf({ run }), path: async () => pathOf(await api.getLatest(record, as("ada"))) }
  }

  it("is paid as part of its approval", async () => {
    const { api, stepId, path, events } = await toPayment()
    expect(events("step.opened").at(-1)).toMatchObject({ data: { step: { id: stepId, checks: ["payment"] } } })
    await api.respondForCheck({ stepId, check: "payment", decision: "approve", data: { charge: "ch_1" } })
    expect(await path()).toBe("manager approved > finance approved > payment approved > approved")
  })

  it("asks finance about a declined card, who approve another try or reject it", async () => {
    const { api, as, stepId, path } = await toPayment()
    const declined = await api.respondForCheck({ stepId, check: "payment", decision: "reject", note: "Card declined." })
    const again = await api.respond({ decision: "approve", stepId: stepOf({ run: declined }) }, as("max"))
    expect(again.run.step).toMatchObject({ key: "payment", waitingOn: { checks: ["payment"] } })
    const second = await api.respondForCheck({ stepId: stepOf(again), check: "payment", decision: "reject" })
    await api.respond({ decision: "reject", stepId: stepOf({ run: second }) }, as("max"))
    expect(await path()).toBe(
      "manager approved > finance approved > payment rejected > declined approved > payment rejected > " +
        "declined rejected > rejected"
    )
  })

  it("says so after an hour when the payment job is lost, and still waits for it", async () => {
    const { api, after, stepId, path, events } = await toPayment()
    await after(60 * 60)
    expect(events("step.overdue")).toMatchObject([{ data: { step: { id: stepId, checks: ["payment"] } } }])
    expect(await path()).toBe("manager approved > finance approved > payment open > running")
    expect(await api.respondForCheck({ stepId, check: "payment", decision: "approve" })).toMatchObject({
      state: "approved"
    })
  })

  it("is never paid without finance while the limit can't be read", async () => {
    const { api, as, given, after, events } = setup(flows)
    given.conditions.overLimit = new Error("The ledger is down.")
    const started = await api.start(record, as("dana"))
    await api.respond({ decision: "approve", stepId: stepOf(started) }, as("meg"))
    await after(60 * 60)
    expect(pathOf(await api.getLatest(record, as("ada")))).toBe("manager approved > running")
    expect(events("run.blocked")).toMatchObject([{ data: { blockedBy: { condition: "overLimit" } } }])
    given.conditions.overLimit = true
    await after(60 * 60)
    expect(pathOf(await api.getLatest(record, as("ada")))).toBe("manager approved > finance open > running")
  })
})

async function refusalCode(call: Promise<unknown>): Promise<unknown> {
  return (await refusal(call)).code
}
