// Fills the app with what people did before, each through the call that the page makes for it.
import { approvalOf, peopleAsked } from "../src/approval"
import { getInvoice } from "../src/invoices.functions"
import { as, call, Visitor, type Someone } from "./visitor"

const runOf = (invoiceId: string) =>
  `/workflows/subjects/invoice/${invoiceId}/flows/invoice-approval/runs/latest` as const

/** An invoice's latest request for approval, and what someone can do with it. */
export const approvalFor = async (who: Someone, invoiceId: string) => (await call(who, `GET ${runOf(invoiceId)}`)).body

/** Who a request waits on, by name. */
export async function waitingOn(invoiceId: string): Promise<string[]> {
  const { run } = await approvalFor("ada", invoiceId)
  if (!run.step?.waitingOn) {
    return []
  }
  const { approvers } = (await as("ada", async () => getInvoice({ data: { id: invoiceId } })))!
  return peopleAsked({ key: run.step.key, ...run.step.waitingOn }, approvers, run.starter.userId).map(
    ({ name }) => name ?? "Someone"
  )
}

/** Connects the studio's Stripe account as Ada, and gives back its connection. */
export async function connectStripe(secret?: string): Promise<{ id: string; path: string }> {
  const { body } = await call("ada", "POST /webhooks/connections", { source: "stripe", secret })
  return body.connection
}

/** Asks for approval of an invoice. */
export const askForApproval = async (who: Someone, invoiceId: string) =>
  call(who, "POST /workflows/runs", approvalOf(invoiceId))

/** Answers the step that a request is at. */
export async function answerApproval(
  who: Someone,
  invoiceId: string,
  decision: "approve" | "changes" | "reject",
  note?: string
) {
  const { run } = await approvalFor("ada", invoiceId)
  return call(who, `PUT /workflows/steps/${run.step.id}/responses/me`, { decision, note })
}

/** Has everyone that a request asks approve it. */
export async function approve(invoiceId: string) {
  await askForApproval("alan", invoiceId)
  await answerApproval("grace", invoiceId, "approve")
  await answerApproval("ada", invoiceId, "approve")
}

/** What someone who opens a link can do, as the Share dialog's switches say it. */
type Access = "organization" | "view" | "comment"

/** Makes a link to an invoice the way the Share dialog does, and gives back its address. */
export async function shareInvoice(
  invoiceId: string,
  access: Access,
  who: Someone = "ada"
): Promise<{ id: string; address: string }> {
  const { body } = await call(who, "POST /short-links", {
    target: { subjectType: "invoice", subjectId: invoiceId },
    grantsView: access !== "organization",
    metadata: { canComment: access === "comment" }
  })
  return { id: body.link.id, address: body.link.shortUrl }
}

/** The browser of someone who opened a link to an invoice, without an account. */
export async function visitorOf(invoiceId: string, access: Access): Promise<Visitor> {
  const visitor = new Visitor()
  await visitor.send((await shareInvoice(invoiceId, access)).address)
  return visitor
}
