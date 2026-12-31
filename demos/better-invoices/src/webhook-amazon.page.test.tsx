// A webhook that goes to a queue at Amazon: Ada adds one with a role of hers, and changes it.
import { screen, waitFor } from "@testing-library/react"
import { http, HttpResponse } from "msw"
import { setupServer } from "msw/node"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vite-plus/test"
import { answerAmazon, closedRole, openRole } from "../test/amazon"
import { answer, lose, replace } from "../test/network"
import { click, openPage, press, textOf, type } from "../test/page"
import { as, call } from "../test/visitor"
import { app, db } from "../test/workspace"
import { btapWebhooksDestination } from "./db/better-apps-schema"
import { setInvoiceStatus } from "./invoices.functions"

const sent: { url: string; body: string }[] = []
const amazon = setupServer(
  http.post("https://:service.amazonaws.com/", async ({ request }) => {
    const call = { url: request.url, body: await request.text() }
    sent.push(call)
    // It takes Amazon a moment.
    vi.setSystemTime(Date.now() + 60)
    const { statusCode, body } = answerAmazon(call)!
    return new HttpResponse(body, { status: statusCode })
  })
)
beforeAll(() => {
  amazon.listen({ onUnhandledFrame: "bypass" })
  // Only the app's server talks to Amazon. The page's own requests stay as they are.
  vi.stubGlobal("fetch", answer)
})
beforeEach(() => void (sent.length = 0))
afterAll(() => amazon.close())

const queueUrl = "https://sqs.eu-west-1.amazonaws.com/111122223333/paid-invoices"
const roleArn = "arn:aws:iam::111122223333:role/paid-invoices"
const place = "Amazon SQS, queue paid-invoices"

/** Adds a queue the way the form does, and gives back its page. */
async function addQueue() {
  const queue = { type: "amazonSqs", queueUrl, roleArn }
  const { status, body } = await call("ada", "POST /webhooks/destinations", { queue, events: ["*"] })
  expect(status).toBe(201)
  return { id: body.destination.id as string, page: `/settings/webhooks/${body.destination.id}` }
}

const field = (name: string) => screen.getByRole<HTMLInputElement>("textbox", { name: new RegExp(`^${name}`) })

const readFacts = async () => {
  await screen.findByRole("heading", { name: "Details" })
  return [...document.querySelectorAll("dl.webhook-facts > div")].map(textOf)
}

/** What someone has to put in the role, by name. */
const readSetup = () => [...document.querySelectorAll("dl.queue-setup > div")].map(textOf)

describe("a queue at Amazon", () => {
  it("is added with a role, which gets everything it needs", async () => {
    await openPage("/settings/webhooks/new", "ada")
    expect(await screen.findByText(/^We put each event in your queue at Amazon, Azure, or Cloudflare\./)).toBeDefined()
    await click(screen.getByRole("radio", { name: "A queue" }))
    expect(screen.getByRole("radio", { name: "Amazon SQS" }).getAttribute("aria-checked")).toBe("true")
    await press("Add webhook")
    expect(await screen.findByText("Enter the queue URL.")).toBeDefined()
    expect(screen.getByText("Enter the role ARN.")).toBeDefined()

    // The role is for one queue, so that comes first.
    await press("Create the role at Amazon")
    expect(await screen.findByText("Enter the URL of a standard queue first.")).toBeDefined()
    await waitFor(() => expect(document.activeElement).toBe(field("Queue URL")))
    await press("Set it up yourself")
    const { externalId } = (await call("ada", "GET /webhooks/queue-types/amazonSqs")).body.queueType
    expect(externalId).toMatch(/^org:/)
    expect(readSetup()).toEqual([
      "Our AWS account444455556666",
      `External ID${externalId}`,
      "Permission policyEnter the queue URL first."
    ])
    await type("Queue URL", queueUrl)
    expect(readSetup()[2]).toBe("Permission policyAllows only sqs:SendMessage, on this queue")
    await press("Copy Permission policy")
    expect(await screen.findByText("Permission policy copied")).toBeDefined()
    const link = screen.getByRole<HTMLAnchorElement>("link", { name: "Create the role at Amazon" })
    expect(link.href).toMatch(/^https:\/\/eu-west-1\.console\.aws\.amazon\.com\/cloudformation\//)
    expect(link.href).toContain(encodeURIComponent(externalId))

    await type("Role ARN", openRole)
    await press("Add webhook")
    expect(await screen.findByText(/^This role also works without the external ID/)).toBeDefined()
    await waitFor(() => expect(document.activeElement).toBe(field("Role ARN")))
    await type("Role ARN", roleArn)
    await press("Add webhook")

    expect(await screen.findByRole("heading", { level: 1, name: place })).toBeDefined()
    expect(await screen.findByText("Webhook added")).toBeDefined()
    expect((await readFacts()).slice(0, 2)).toEqual([`Queue URL${queueUrl}`, `Role ARN${roleArn}`])

    sent.length = 0
    await as("ada", async () => setInvoiceStatus({ data: { id: "inv-1009", status: "paid" } }))
    await app.deliverEvents()
    await waitFor(() => {
      const messages = sent.filter(({ url }) => url === "https://sqs.eu-west-1.amazonaws.com/")
      expect(messages.map(({ body }) => body)).toEqual([expect.stringContaining('\\"type\\":\\"invoice.paid\\"')])
    })
  })

  it("says so when its role stops letting us in", async () => {
    const { page } = await addQueue()
    await db.update(btapWebhooksDestination).set({ queue: { type: "amazonSqs", queueUrl, roleArn: closedRole } })
    await as("ada", async () => setInvoiceStatus({ data: { id: "inv-1009", status: "paid" } }))
    await app.deliverEvents()
    await waitFor(async () => {
      const [webhook] = await db.select().from(btapWebhooksDestination)
      expect(webhook?.failingSince).not.toBeNull()
    })
    await openPage(page, "ada")
    expect(await screen.findByText("Amazon doesn’t let us send to this queue")).toBeDefined()
    await click(screen.getByRole("link", { name: "Check the role" }))
    await waitFor(() => expect(document.activeElement).toBe(field("Role ARN")))
  })

  it("can be another one, with a role that lets us in", async () => {
    const { id, page } = await addQueue()
    await openPage(`${page}/edit?field=access`, "ada")
    await waitFor(() => expect(document.activeElement).toBe(field("Role ARN")))
    expect(field("Queue URL").value).toBe(queueUrl)
    expect(screen.queryByRole("radio", { name: "Amazon SQS" })).toBeNull()
    await type("Queue URL", `${queueUrl}-2`)
    await type("Role ARN", closedRole)
    await press("Save changes")
    expect(await screen.findByText(/^Amazon doesn't let us use this role\./)).toBeDefined()
    await type("Role ARN", roleArn)
    await press("Save changes")
    expect(await screen.findByRole("heading", { level: 1, name: `${place}-2` })).toBeDefined()
    const { destination } = (await call("ada", `GET /webhooks/destinations/${id}`)).body
    expect(destination.queue).toEqual({ type: "amazonSqs", queueUrl: `${queueUrl}-2`, roleArn })
  })
})

describe("the services to choose from", () => {
  const offer = (...queueTypes: { type: string }[]) =>
    replace("GET", /\/queue-types$/, () => Response.json({ queueTypes }))

  it("are no question when there's only one", async () => {
    offer({ type: "cloudflareQueues" })
    await openPage("/settings/webhooks", "ada")
    expect(await screen.findByText(/A web address is all you need, or a queue at Cloudflare\.$/)).toBeDefined()
    await click(screen.getByRole("link", { name: "Add webhook" }))
    await click(await screen.findByRole("radio", { name: "A queue" }))
    expect(screen.queryByRole("radio", { name: "Cloudflare Queues" })).toBeNull()
    expect(field("Queue ID")).toBeDefined()
  })

  it("are left out when there are none", async () => {
    offer()
    await openPage("/settings/webhooks", "ada")
    expect(await screen.findByText(/A web address is all you need\.$/)).toBeDefined()
    await click(screen.getByRole("link", { name: "Add webhook" }))
    expect(await screen.findByRole("textbox", { name: /^Address/ })).toBeDefined()
    expect(screen.queryByRole("radio", { name: "A queue" })).toBeNull()
  })

  it("have the steps for a role on the page when there's no template for it", async () => {
    const setup = { type: "amazonSqs", accountId: "444455556666", externalId: "org:one", templateUrl: null }
    offer(setup as { type: string })
    await openPage("/settings/webhooks/new", "ada")
    await click(await screen.findByRole("radio", { name: "A queue" }))
    expect(readSetup()[1]).toBe("External IDorg:one")
    expect(screen.queryByRole("button", { name: "Create the role at Amazon" })).toBeNull()
    expect(screen.getByText("It’s at the top of the role’s page at Amazon.")).toBeDefined()
  })

  it.each(["/settings/webhooks/new", "edit"])("can load again after they couldn't, on %s", async (path) => {
    const address = path === "edit" ? `${(await addQueue()).page}/edit` : path
    const connection = lose("GET", /\/queue-types$/)
    await openPage(address, "ada")
    expect(await screen.findByRole("alert")).toBeDefined()
    connection.mend()
    await press("Try again")
    expect(await screen.findByRole("textbox", { name: "Name" })).toBeDefined()
  })
})
