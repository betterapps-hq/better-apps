// What an organization's own systems hear about its invoices.
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test"
import { startReceiver, type Receiver } from "../test/receiver"
import { approve } from "../test/steps"
import { as, call, type Person } from "../test/visitor"
import { app, db } from "../test/workspace"
import type { InvoiceStatus } from "./db/schema"
import { setInvoiceStatus } from "./invoices.functions"

let receiver: Receiver
beforeEach(async () => {
  receiver = await startReceiver()
})
afterEach(async () => receiver.close())

/** Adds a webhook for every event, and gives back its secret. */
async function addWebhook(): Promise<string> {
  const { body } = await call("ada", "POST /webhooks/destinations", { url: receiver.url, events: ["*"] })
  return body.secret.value
}

const move = async (who: Person, id: string, status: InvoiceStatus) =>
  as(who, async () => setInvoiceStatus({ data: { id, status } }))

/** What the receiver got by now, in the order it happened. */
async function heard(secret: string, count: number) {
  await app.deliverEvents()
  await vi.waitFor(() => expect(receiver.requests).toHaveLength(count))
  const events = await receiver.read(secret)
  return events.sort((a, b) => a.timestamp.localeCompare(b.timestamp))
}

it("is each change to an invoice, with how it is after that", async () => {
  const secret = await addWebhook()
  const steps: InvoiceStatus[] = ["overdue", "paid", "sent", "draft"]
  for (const [minute, status] of steps.entries()) {
    vi.setSystemTime(Date.UTC(2026, 10, 6, 13, minute))
    await move("alan", "inv-1009", status)
    // The clock moves a minute each time, and what's still being sent by then is tried again.
    await vi.waitFor(() => expect(receiver.requests).toHaveLength(minute + 1))
  }
  const events = await heard(secret, 4)
  expect(events.map(({ type, data }) => [type, (data as { invoice: unknown }).invoice])).toEqual([
    ["invoice.overdue", expect.objectContaining({ number: "INV-1009", status: "overdue", paidOn: null })],
    ["invoice.paid", expect.objectContaining({ status: "paid", paidOn: "2026-11-06" })],
    ["invoice.unpaid", expect.objectContaining({ status: "sent", paidOn: null })],
    ["invoice.reopened", expect.objectContaining({ status: "draft", paidOn: null })]
  ])
})

it("is nothing about a change that wasn't saved, or that changes nothing", async () => {
  const secret = await addWebhook()
  const save = db.batch.bind(db)
  vi.spyOn(db, "batch").mockImplementationOnce(async (queries) => {
    await move("alan", "inv-1009", "overdue")
    return save(queries)
  })
  await expect(move("grace", "inv-1009", "paid")).rejects.toThrow("Someone else just changed this invoice.")
  await move("grace", "inv-1009", "overdue")
  expect((await heard(secret, 1)).map(({ type }) => type)).toEqual(["invoice.overdue"])
})

it("is what people say and decide about an invoice, but not what's only for the team", async () => {
  const secret = await addWebhook()
  const about = { subjectType: "invoice", subjectId: "inv-1009" }
  await call("grace", "POST /comments/threads", { ...about, comment: { body: "Thank you!" } })
  await call("grace", "POST /comments/threads", { ...about, visibility: "team", comment: { body: "They pay late" } })
  await approve("inv-1013")
  const events = await heard(secret, 4)
  expect(events.map(({ type }) => type).sort()).toEqual([
    "comment.created",
    "run.approved",
    "run.started",
    "thread.created"
  ])
  expect(JSON.stringify(events)).not.toContain("They pay late")
})
