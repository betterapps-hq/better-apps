import { describe, expect, it } from "vite-plus/test"
import { flows, refusal, sam, setup } from "../test/app.js"
import { seniorReview } from "../test/flows.js"
import type { Flow, FlowPreview } from "./index.js"

/** A preview as a line, with passed over steps in brackets. */
const lineOf = ({ steps, state }: FlowPreview) =>
  [
    ...steps.map(({ key, isPassedOver, decision, isBlocked }) =>
      isPassedOver ? `(${key})` : `${key} ${isBlocked ? "blocked" : (decision ?? "open")}`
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
    expect(await app.db.count({ model: "workflowRun" })).toBe(0)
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
    expect(lineOf(await api.preview({ ...invoice, responses: [declined] }, as("dana")))).toBe("manager blocked > ")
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

  it("is for whoever can start the run, and never shows an address", async () => {
    const { api, as, post } = setup(flows)
    const input = { ...design, approvers: { client: [sam] } }
    expect(await refusal(api.preview(input, as("gus")))).toMatchObject({ code: "NOT_FOUND" })
    expect((await post("preview", input)).status).toBe(401)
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
