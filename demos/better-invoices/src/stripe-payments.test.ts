// What a payment at an organization's own Stripe account does to its invoices.
import { eq } from "drizzle-orm"
import { beforeEach, expect, it, vi } from "vite-plus/test"
import { ownerOf } from "../test/organizations"
import { connectStripe } from "../test/steps"
import { payment, stripeSecret } from "../test/stripe"
import { as, browserOf, call } from "../test/visitor"
import { app, db } from "../test/workspace"
import { loadInvoiceActivity } from "./activity.functions"
import { invoice, type InvoiceStatus } from "./db/schema"
import { setInvoiceStatus } from "./invoices.functions"

/** What INV-1009 is for, in cents. */
const amount = 77_015

let connection: { id: string; path: string }
beforeEach(async () => {
  connection = await connectStripe(stripeSecret)
})

/** Sends a payment as Stripe does, and waits until the app has handled it, which is after its answer. */
async function pay(paid: Partial<Parameters<typeof payment>[0]> = {}) {
  const sent = await payment({ invoice: "INV-1009", amount, ...paid })
  const { status } = await browserOf(null).send(connection.path, sent)
  await vi.waitFor(async () => expect(await received()).not.toContainEqual(["pending", null]))
  return status
}

const find = async (id = "inv-1009") => (await db.select().from(invoice).where(eq(invoice.id, id)))[0]!
const move = async (status: InvoiceStatus) =>
  as("ada", async () => setInvoiceStatus({ data: { id: "inv-1009", status } }))

/** What came in, the latest first, with what the organization reads about it. */
async function received() {
  const { body } = await call("ada", `GET /webhooks/connections/${connection.id}/received-events`)
  return (body.receivedEvents as { status: string; error: string | null }[]).map(({ status, error }) => [status, error])
}

it("marks its invoice as paid, once, and nobody did that by hand", async () => {
  expect(await pay()).toBe(200)
  expect(await find()).toMatchObject({ status: "paid", paidOn: "2026-11-06" })
  expect(await pay()).toBe(200)
  expect(await pay({ id: "evt_2" })).toBe(200)
  expect(await received()).toEqual([
    ["handled", null],
    ["handled", null]
  ])
  const activity = await as("ada", async () => loadInvoiceActivity({ data: { invoiceId: "inv-1009" } }))
  expect(activity.filter(({ type }) => type === "paid")).toMatchObject([{ person: null }])
})

it.each([
  ["no invoice", { invoice: undefined }, "This payment doesn’t say which invoice it’s for."],
  ["one that isn't there", { invoice: "INV-9999" }, "You have no invoice INV-9999."],
  ["a draft", { invoice: "INV-1013" }, "INV-1013 is still a draft."],
  ["another amount", { amount: 10_000 }, "INV-1009 is for $770.15, and this payment is $100.00."],
  ["another currency", { currency: "eur" }, "INV-1009 is for $770.15, and this payment is €770.15."]
])("changes nothing when it's for %s, and says so", async (_, paid, reason) => {
  expect(await pay(paid)).toBe(200)
  expect(await received()).toEqual([["failed", reason]])
  expect((await find()).status).toBe("sent")
})

it("never reaches the invoices of another organization", async () => {
  const visitor = await ownerOf("Quartz", "Quinn")
  const { body } = await call(visitor, "POST /webhooks/connections", { source: "stripe", secret: "whsec_of_quartz" })
  const theirs = await payment({ invoice: "INV-1009", amount }, "whsec_of_quartz")
  expect((await browserOf(null).send(body.connection.path, theirs)).status).toBe(200)
  expect((await browserOf(null).send(connection.path, theirs)).status).toBe(401)
  await vi.waitFor(async () => {
    const log = await call(visitor, `GET /webhooks/connections/${body.connection.id}/received-events`)
    expect(log.body.receivedEvents).toMatchObject([{ status: "failed", error: "You have no invoice INV-1009." }])
  })
  expect(await received()).toEqual([])
  expect((await find()).status).toBe("sent")
})

it("is tried again when someone changes the invoice at the same moment", async () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined)
  const save = db.batch.bind(db)
  vi.spyOn(db, "batch").mockImplementationOnce(async (queries) => {
    await move("overdue")
    return save(queries)
  })
  expect(await pay()).toBe(200)
  expect((await find()).status).toBe("overdue")
  expect(await received()).toEqual([["pending", "The app couldn't handle this."]])
  vi.setSystemTime(Date.now() + 60_000)
  await app.deliverEvents()
  expect((await find()).status).toBe("paid")
  expect(await received()).toEqual([["handled", null]])
})
