import { describe, expect, it } from "vite-plus/test"
import { flows, pathOf, refusal, sam, setup, stepOf } from "../test/app.js"
import { seniorReview } from "../test/flows.js"
import type { Flow, FlowPreview, Step } from "./index.js"

/** A preview as a line, with passed over steps in brackets. */
const lineOf = ({ steps, state }: FlowPreview) =>
  [
    ...steps.map(({ key, passedOver, decision, blocked }) =>
      passedOver ? `(${key})` : `${key} ${blocked ? "blocked" : (decision ?? "open")}`
    ),
    state
  ].join(" > ")

const design = { subjectType: "design", subjectId: "acme-site", flow: "design-approval" } as const
const application = { subjectType: "application", subjectId: "hoa-fence", flow: "structure-application" } as const
const invoice = { subjectType: "invoice", subjectId: "acme-1", flow: "invoice-payment" } as const

describe("preview", () => {
  it("follows the agency's flow, and says who each step would ask", async () => {
    const { app, api, as, events } = setup(flows)
    const approved = await api.preview({ ...design, approvers: { client: [sam] } }, as("dana"))
    expect(lineOf(approved)).toBe("designer approve > brand approve > reviews approve > publish approve > approved")
    const [designer, brand, reviews, publish] = approved.steps
    expect(designer?.people).toMatchObject([{ userId: "dana", name: "Dana Designer" }])
    expect(brand?.checks).toEqual(["brand"])
    expect(reviews?.people.map(({ name }) => name)).toEqual(["Lea Legal", "Lou Legal", "Sam Client"])
    expect(publish?.roles).toEqual(["account-manager"])
    expect(await app.db.count({ model: "workflows.run" })).toBe(0)
    expect(events()).toEqual([])

    const back = await api.preview(
      {
        ...design,
        approvers: { client: [sam] },
        responses: [
          { step: "brand", decision: "reject", check: "brand" },
          { step: "reviews", decision: "changes" }
        ]
      },
      as("dana")
    )
    expect(lineOf(back)).toBe(
      "designer approve > brand reject > designer approve > brand approve > reviews changes > " +
        "designer approve > brand approve > reviews approve > publish approve > approved"
    )
  })

  it("follows the association's flow through a missed quorum, an appeal and a hearing", async () => {
    const { api, as, given } = setup(flows)
    given.conditions.structural = false
    expect(lineOf(await api.preview(application, as("amy")))).toBe(
      "staff approve > committee approve > (board) > approved"
    )
    const missed = [
      { step: "committee", decision: "overdue" },
      { step: "committee", decision: "overdue" }
    ] as const
    expect(lineOf(await api.preview({ ...application, responses: missed }, as("amy")))).toBe(
      "staff approve > committee overdue > committee overdue > hearing approve > approved"
    )
    const silent = [
      { step: "committee", decision: "reject" },
      { step: "appeal", decision: "overdue" }
    ] as const
    expect(lineOf(await api.preview({ ...application, responses: silent }, as("amy")))).toBe(
      "staff approve > committee reject > appeal overdue > rejected"
    )
  })

  it("follows a booking and an invoice", async () => {
    const { api, as } = setup(flows)
    const booking = { subjectType: "booking", subjectId: "solo-1", flow: "host-approval" } as const
    // The server previews for nobody, so there's no guest to go back to.
    expect(lineOf(await api.preview({ ...booking, responses: [{ step: "host", decision: "overdue" }] }))).toBe(
      "host overdue > approved"
    )
    expect(lineOf(await api.preview({ ...booking, responses: [{ step: "host", decision: "changes" }] }))).toBe(
      "host changes > starter blocked > "
    )
    const declined = { step: "payment", decision: "reject", check: "payment" } as const
    expect(lineOf(await api.preview({ ...invoice, responses: [declined] }, as("dana")))).toBe(
      "manager approve > finance approve > payment reject > declined approve > payment approve > approved"
    )
  })

  it("stops at a deadline that leads nowhere, and at a step with nobody to ask", async () => {
    const { api, as, given } = setup(flows)
    given.groups.staff = []
    expect(lineOf(await api.preview(application, as("amy")))).toBe("staff blocked > ")
    given.groups.staff = [{ userId: "stan" }]
    const late = [{ step: "staff", decision: "overdue" }] as const
    expect(lineOf(await api.preview({ ...application, responses: late }, as("amy")))).toBe("staff open > ")
  })

  it("gives a route's condition the response it's asked about", async () => {
    const seen: unknown[] = []
    const { api, as } = setup(
      { senior: seniorReview },
      { conditions: { manyIssues: ({ response }) => seen.push(response) > 0 && Number(response?.data?.issues) > 10 } }
    )
    const input = {
      subjectType: "design",
      subjectId: "acme-site",
      flow: "senior",
      approvers: { client: [sam] }
    } as const
    const rejecting = (issues: number) =>
      api.preview(
        { ...input, responses: [{ step: "brand", decision: "reject", check: "brand", data: { issues } }] },
        as("dana")
      )
    expect(lineOf(await rejecting(12))).toBe(
      "designer approve > brand reject > senior approve > reviews approve > approved"
    )
    expect(lineOf(await rejecting(2))).toBe(
      "designer approve > brand reject > designer approve > brand approve > reviews approve > approved"
    )
    expect(seen[0]).toEqual({ decision: "reject", check: "brand", note: null, data: { issues: 12 } })
  })

  it("gives a route's condition the approval it supposes, as a run does", async () => {
    const flow = {
      name: "Fast track",
      steps: [
        {
          key: "legal",
          requires: [{ group: "legal" }],
          on: { approve: [{ to: "approved", when: "fast" }, "finance"] }
        },
        { key: "finance", requires: [{ group: "finance" }] }
      ]
    } as const satisfies Flow
    const seen: unknown[] = []
    const fast = ({ response }: { response: { decision: string } | null }) =>
      seen.push(response?.decision) > 0 && response?.decision === "approve"
    const { api, as } = setup({ "design-approval": flow }, { conditions: { fast } })
    expect(lineOf(await api.preview(design, as("dana")))).toBe("legal approve > approved")
    const started = await api.start(design, as("dana"))
    const { run } = await api.respond({ decision: "approve", stepId: stepOf(started) }, as("lea"))
    expect(run.state).toBe("approved")
    expect(new Set(seen)).toEqual(new Set(["approve"]))
  })

  it("is for whoever can start the run, and never shows an address", async () => {
    const { api, as, send } = setup(flows)
    const input = { ...design, approvers: { client: [sam] } }
    expect(await refusal(api.preview(input, as("gus")))).toMatchObject({ code: "NOT_FOUND" })
    expect((await send("POST /previews", input)).status).toBe(401)
    expect(JSON.stringify(await api.preview(input, as("dana")))).not.toContain("client.test")
  })

  it("stops following a flow that goes round for ever", async () => {
    const round = {
      name: "Round",
      steps: [{ key: "one", requires: [{ group: "legal" }], on: { reject: "one" } }]
    } as const satisfies Flow
    const { api, as } = setup({ round })
    const responses = Array.from({ length: 50 }, () => ({ step: "one", decision: "reject" }) as const)
    const { steps, state } = await api.preview(
      { subjectType: "design", subjectId: "acme-site", flow: "round", responses },
      as("dana")
    )
    expect([steps.length, state]).toEqual([51, "approved"])
  })
})

describe("a preview of a `separate` flow", () => {
  const record = { subjectType: "design", subjectId: "acme-site", flow: "twice" } as const
  const twice = (first: Step["requires"], second: Step["requires"], rest: Pick<Step, "on" | "deadline"> = {}) => ({
    twice: {
      name: "Twice",
      steps: [
        { key: "first", requires: first, ...rest },
        { key: "second", requires: second }
      ],
      separate: true
    } satisfies Flow
  })

  it("stops where the only person to ask has responded already, as the run does", async () => {
    const { api, as, given } = setup(twice([{ group: "staff" }], [{ group: "legal" }]))
    given.groups.staff = [{ userId: "lea" }]
    given.groups.legal = [{ userId: "lea" }]
    const { steps, state } = await api.preview(record, as("dana"))
    expect(lineOf({ steps, state })).toBe("first approve > second blocked > ")
    expect(steps[1]?.people).toEqual([])
    const view = await api.respond(
      { decision: "approve", stepId: stepOf(await api.start(record, as("dana"))) },
      as("lea")
    )
    expect(pathOf(view)).toBe("first approved > second open > running")
    expect(view.run?.blocked).toBe(true)
  })

  it("asks the same person again when the flow isn't `separate`", async () => {
    const { twice: flow } = twice([{ group: "staff" }], [{ group: "staff" }])
    const { api, as, given } = setup({ twice: { ...flow, separate: false } })
    given.groups.staff = [{ userId: "lea" }]
    expect(lineOf(await api.preview(record, as("dana")))).toBe("first approve > second approve > approved")
  })

  it("leaves nobody out when someone unknown with a role could have rejected it", async () => {
    const rest = { on: { reject: "second" } }
    const requires = [{ role: "account-manager" }, { people: [{ userId: "lea" }] }] as const
    const { api, as, identity } = setup(twice(requires, [{ people: [{ userId: "lea" }] }], rest))
    // The provider can't list who has a role.
    Object.assign(identity, { listMembers: undefined })
    const responses = [{ step: "first", decision: "reject" }] as const
    expect(lineOf(await api.preview({ ...record, responses }, as("dana")))).toBe(
      "first reject > second approve > approved"
    )
  })

  it("leaves out everyone a step needs, and those a role names", async () => {
    const everyone = setup(twice([{ group: "legal", count: "all" }], [{ people: [{ userId: "lea" }, sam] }]))
    const { steps } = await everyone.api.preview(record, everyone.as("dana"))
    expect(steps[1]?.people.map(({ name }) => name)).toEqual(["Sam Client"])

    const role = setup(twice([{ role: "account-manager", count: 2 }], [{ group: "finance" }]))
    expect(lineOf(await role.api.preview(record, role.as("dana")))).toBe("first approve > second blocked > ")
  })

  it("leaves nobody out when any of several people could have responded", async () => {
    const { api, as } = setup(twice([{ group: "legal" }], [{ group: "legal" }]))
    const { steps, state } = await api.preview(record, as("dana"))
    expect(state).toBe("approved")
    expect(steps[1]?.people.map(({ name }) => name)).toEqual(["Lea Legal", "Lou Legal"])
  })

  it("leaves out the only person who could have rejected it, and nobody for a deadline or a check", async () => {
    const rest = { on: { reject: "second", overdue: "second" }, deadline: { dueAfter: 60 } }
    const answering = async (
      requires: Step["requires"],
      response: { decision: "reject" | "overdue"; check?: string }
    ) => {
      const { api, as, given } = setup(twice(requires, [{ group: "staff" }], rest))
      given.groups.staff = [{ userId: "lea" }]
      return lineOf(await api.preview({ ...record, responses: [{ step: "first", ...response }] }, as("dana")))
    }
    expect(await answering([{ group: "staff" }], { decision: "reject" })).toBe("first reject > second blocked > ")
    expect(await answering([{ group: "staff" }], { decision: "overdue" })).toBe(
      "first overdue > second approve > approved"
    )
    expect(await answering([{ group: "legal" }], { decision: "reject" })).toBe(
      "first reject > second approve > approved"
    )
    expect(await answering([{ group: "staff" }, { check: "brand" }], { decision: "reject", check: "brand" })).toBe(
      "first reject > second approve > approved"
    )
  })
})
