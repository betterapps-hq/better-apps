// A webhook that goes to a queue at Azure: Ada adds one with a connection string, and changes it.
import { screen, waitFor } from "@testing-library/react"
import { http, HttpResponse } from "msw"
import { setupServer } from "msw/node"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vite-plus/test"
import { answerAzure, closedPolicy, connectionStringOf } from "../test/azure"
import { answer } from "../test/network"
import { click, openPage, press, textOf, type } from "../test/page"
import { as, call } from "../test/visitor"
import { app, db } from "../test/workspace"
import { btapWebhooksDestination } from "./db/better-apps-schema"
import { setInvoiceStatus } from "./invoices.functions"

const sent: { url: string; body: string }[] = []
let isFull = false
const azure = setupServer(
  http.post("https://acme-prod.servicebus.windows.net/*", async ({ request }) => {
    const { url } = request
    sent.push({ url, body: await request.text() })
    // It takes Azure a moment.
    vi.setSystemTime(Date.now() + 60)
    const { statusCode, body } = isFull
      ? { statusCode: 403, body: "The maximum entity size has been reached." }
      : answerAzure({ url, headers: Object.fromEntries(request.headers) })!
    return new HttpResponse(body, { status: statusCode })
  })
)
beforeAll(() => {
  azure.listen({ onUnhandledFrame: "bypass" })
  // Only the app's server talks to Azure. The page's own requests stay as they are.
  vi.stubGlobal("fetch", answer)
})
beforeEach(() => {
  sent.length = 0
  isFull = false
})
afterAll(() => azure.close())

const place = "Azure Service Bus, queue paid-invoices"
const queue = { type: "azureServiceBus", namespace: "acme-prod", queueName: "paid-invoices" } as const

/** Adds a queue the way the form does, and gives back its page. */
async function addQueue() {
  const input = { type: "azureServiceBus", connectionString: connectionStringOf("paid-invoices") }
  const { status, body } = await call("ada", "POST /webhooks/destinations", { queue: input, events: ["*"] })
  expect(status).toBe(201)
  return { id: body.destination.id as string, page: `/settings/webhooks/${body.destination.id}` }
}

const readQueue = async (id: string) => (await call("ada", `GET /webhooks/destinations/${id}`)).body.destination.queue

async function pay() {
  await as("ada", async () => setInvoiceStatus({ data: { id: "inv-1009", status: "paid" } }))
  await app.deliverEvents()
}

/** Waits until what was sent has been refused. */
const beRefused = async () =>
  waitFor(async () => {
    const [webhook] = await db.select().from(btapWebhooksDestination)
    expect(webhook?.failingSince).not.toBeNull()
  })

describe("a queue at Azure", () => {
  it("is added with the connection string of a policy on it", async () => {
    await openPage("/settings/webhooks/new", "ada")
    await click(await screen.findByRole("radio", { name: "A queue" }))
    await click(screen.getByRole("radio", { name: "Azure Service Bus" }))
    expect(screen.getByText("Add a policy, and select only Send.")).toBeDefined()
    await press("Add webhook")
    expect(await screen.findByText("Enter the connection string.")).toBeDefined()

    // The one of the whole namespace opens every queue in it.
    await type("Connection string", connectionStringOf("").replace(";EntityPath=", ""))
    await press("Add webhook")
    expect(await screen.findByText(/^This connection string opens every queue in your namespace\./)).toBeDefined()
    const field = screen.getByLabelText<HTMLInputElement>(/^Connection string/)
    await waitFor(() => expect(document.activeElement).toBe(field))
    expect(field.type).toBe("password")
    await type("Connection string", connectionStringOf("paid-invoices"))
    await press("Add webhook")

    expect(await screen.findByRole("heading", { level: 1, name: place })).toBeDefined()
    expect(await screen.findByText("Webhook added")).toBeDefined()
    await screen.findByRole("heading", { name: "Details" })
    const facts = [...document.querySelectorAll("dl.webhook-facts > div")].map(textOf)
    expect(facts.slice(0, 3)).toEqual(["Namespaceacme-prod", "Queuepaid-invoices", "Policybetter-invoices"])

    await pay()
    await waitFor(() =>
      expect(sent).toEqual([
        {
          url: "https://acme-prod.servicebus.windows.net/paid-invoices/messages",
          body: expect.stringContaining('\\"type\\":\\"invoice.paid\\"')
        }
      ])
    )
  })

  it("says so when Azure no longer accepts its connection string", async () => {
    const { page } = await addQueue()
    await db.update(btapWebhooksDestination).set({ queue: { ...queue, policyName: closedPolicy } })
    await pay()
    await beRefused()
    await openPage(page, "ada")
    expect(await screen.findByText("Azure no longer accepts the connection string")).toBeDefined()
    await click(screen.getByRole("link", { name: "Enter a new one" }))
    const field = await screen.findByLabelText(/^New connection string/)
    await waitFor(() => expect(document.activeElement).toBe(field))
  })

  it("isn't about its connection string when the queue is full", async () => {
    const { page } = await addQueue()
    isFull = true
    await pay()
    await beRefused()
    await openPage(page, "ada")
    expect(await screen.findByText("Your queue isn’t accepting events")).toBeDefined()
    expect(screen.queryByRole("link", { name: "Enter a new one" })).toBeNull()
  })

  it("keeps its connection string until someone enters another", async () => {
    const { id, page } = await addQueue()
    await openPage(`${page}/edit`, "ada")
    expect(await screen.findByText(place)).toBeDefined()
    await type("Name", "Reports")
    await press("Save changes")
    expect(await screen.findByRole("heading", { level: 1, name: "Reports" })).toBeDefined()
    expect(await readQueue(id)).toEqual({ ...queue, policyName: "better-invoices" })

    await click(screen.getByRole("link", { name: "Edit" }))
    await screen.findByRole("heading", { level: 1, name: /^Edit/ })
    await type("New connection string", connectionStringOf("all-invoices"))
    await press("Save changes")
    expect(await screen.findByRole("heading", { level: 1, name: "Reports" })).toBeDefined()
    expect(await readQueue(id)).toEqual({ ...queue, queueName: "all-invoices", policyName: "better-invoices" })
  })
})
