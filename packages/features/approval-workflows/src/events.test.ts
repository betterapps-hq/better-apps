import { describe, expect, it } from "vite-plus/test"
import { day, setup, stepOf, stopTheClock } from "../test/app.js"
import type { Flow } from "./index.js"

stopTheClock()

const site = { subjectType: "design", subjectId: "acme-site" } as const
const record = { ...site, flow: "review" } as const
const review = {
  name: "Review",
  steps: [
    { key: "legal", requires: [{ group: "legal" }], deadline: { dueAfter: 2 * day, remindBefore: day } },
    { key: "finance", requires: [{ group: "finance" }] }
  ]
} as const satisfies Flow

/** What `audit` has heard since the last time: each type, and whether it was restricted. */
const heardBy = ({ heard }: { heard: { type: string; isRestricted: boolean }[] }) =>
  heard.splice(0).map(({ type, isRestricted }) => [type, isRestricted])

describe("a feature that hears every event", () => {
  it("hears which organization a run is in, and all about its steps", async () => {
    const made = setup({ review })
    const { api, as, after, heard } = made
    const view = await api.start(record, as("dana"))
    const stepId = stepOf(view)
    await after(day)
    await api.remind({ stepId }, as("ada"))
    await api.reassign({ stepId, from: { userId: "lou" }, to: { userId: "mia" } }, as("ada"))
    const next = await api.respond({ decision: "approve", stepId, note: "Fine by me" }, as("lea"))
    await api.respond({ decision: "approve", stepId: stepOf(next) }, as("max"))
    expect(new Set(heard.map(({ orgId }) => orgId))).toEqual(new Set(["acme"]))
    expect(heard.map(({ subjects }) => subjects)).toEqual(heard.map(() => [site]))
    expect(heard.find(({ type }) => type === "step.dueSoon")?.data).toMatchObject({ closed: false })
    expect(heard.find(({ type }) => type === "run.approved")?.data).toMatchObject({
      run: { state: "approved" },
      step: { key: "finance" },
      response: { person: { userId: "max" } },
      votes: []
    })
    expect(heardBy(made)).toEqual([
      ["run.started", false],
      ["step.opened", false],
      ["step.dueSoon", false],
      ["assignment.reminded", false],
      ["assignment.removed", false],
      ["assignment.added", false],
      ["response.recorded", false],
      ["step.ended", false],
      ["step.opened", false],
      ["response.recorded", false],
      ["step.ended", false],
      ["run.approved", false]
    ])
  })

  it("hears that a run is restricted when the app says so of its record", async () => {
    const made = setup({ review })
    const { run } = await made.api.start({ ...record, subjectId: "acme-secret" }, made.as("dana"))
    await made.api.cancel({ runId: run.id }, made.as("dana"))
    expect(heardBy(made)).toEqual([
      ["run.started", true],
      ["step.opened", true],
      ["step.ended", true],
      ["run.cancelled", true]
    ])
  })

  it("hears that every step is restricted where the app says who sees one, and nothing of a step from its run", async () => {
    const made = setup({ review }, { canSeeStep: () => undefined })
    const { api, as, heard, events, given } = made
    const legal = given.groups.legal
    given.groups.legal = []
    const view = await api.start(record, as("dana"))
    await api.reassign({ stepId: stepOf(view), to: { userId: "lea" } }, as("ada"))
    given.groups.legal = legal
    const next = await api.respond({ decision: "approve", stepId: stepOf(view) }, as("lea"))
    await api.respond({ decision: "reject", stepId: stepOf(next), note: "Too dear" }, as("mia"))
    const again = await api.start(record, as("dana"))
    await api.cancel({ runId: again.run.id, note: "Never mind" }, as("dana"))

    const isOfRun = ({ type }: { type: string }) => type.startsWith("run.")
    expect(heard.filter(({ isRestricted }) => !isRestricted)).toEqual(heard.filter(isOfRun))
    const fields = heard.filter(isOfRun).flatMap(({ data }) => Object.keys(data as object))
    expect(fields.filter((field) => ["step", "response", "votes", "blockedBy"].includes(field))).toEqual([])
    const types = heard.map(({ type }) => type)
    expect(types).toEqual(
      expect.arrayContaining(["run.blocked", "run.unblocked", "run.rejected", "run.cancelled", "step.ended"])
    )
    expect(heard.find(({ type }) => type === "run.cancelled")?.data).toMatchObject({ note: "Never mind" })
    // The app's own code still gets it all when it listens for one by name.
    expect(events("run.rejected")[0]?.data).toMatchObject({
      step: { key: "finance" },
      response: { person: { userId: "mia" }, note: "Too dear" }
    })
  })

  it("hears that saying who hasn't voted yet in a closed vote is restricted", async () => {
    const made = setup({
      review: {
        name: "Review",
        steps: [
          {
            key: "vote",
            requires: [{ group: "legal", count: "all", vote: { closed: true } }],
            deadline: { dueAfter: 2 * day, remindBefore: day }
          }
        ]
      }
    })
    const { api, as, after, heard, events } = made
    const stepId = stepOf(await api.start(record, as("dana")))
    await api.respond({ decision: "approve", stepId }, as("lea"))
    await api.remind({ stepId }, as("ada"))
    await after(day)
    await after(day)
    for (const type of ["assignment.reminded", "step.dueSoon", "step.overdue"]) {
      expect(events(type)).toMatchObject([{ data: { closed: true, step: { people: [{ userId: "lou" }] } } }])
    }
    expect(heard.filter(({ isRestricted }) => isRestricted).map(({ type }) => type)).toEqual([
      "assignment.reminded",
      "step.dueSoon",
      "step.overdue"
    ])
  })

  it("hears that a run is in another organization now, and not where it came from", async () => {
    const made = setup({ review })
    const { api, as, moved, heard } = made
    await api.start(record, as("dana"))
    moved.set(site.subjectId, "globex")
    await api.moveSubject({ ...site, toOrgId: "globex" })
    const event = heard.find(({ type }) => type === "run.moved")
    expect(event).toMatchObject({ orgId: "globex", isRestricted: false, data: { run: { orgId: "globex" } } })
    expect(event?.data).not.toHaveProperty("fromOrgId")
    expect(heard.find(({ type }) => type === "run.cancelled")).toMatchObject({ orgId: "acme" })
  })

  it("hears of an organization's flows, which everyone there may know of", async () => {
    const made = setup(
      { review },
      { subjects: { design: { flows: ["review"], orgFlows: true, canStart: () => true } } }
    )
    const { api, as, heard } = made
    await api.createFlow({ key: "extra", subjectTypes: ["design"], definition: review }, as("ada"))
    await api.updateFlow({ flow: "extra", enabled: false }, as("ada"))
    await api.removeFlow({ flow: "extra" }, as("ada"))
    expect(heard.map(({ orgId }) => orgId)).toEqual(["acme", "acme", "acme"])
    expect(heardBy(made)).toEqual([
      ["flow.created", false],
      ["flow.updated", false],
      ["flow.removed", false]
    ])
  })

  it("has an example of each", () => {
    const without = Object.entries(setup({ review }).feature.events).filter(
      ([, event]) => event.getOrgId && !event.example
    )
    expect(without).toEqual([])
  })
})
