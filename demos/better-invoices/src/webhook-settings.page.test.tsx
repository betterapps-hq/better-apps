// An organization's webhooks: Ada adds one and sees what it gets, and nobody else sees them.
import { screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"
import { lose } from "../test/network"
import { click, dialog, itemsIn, load, openPage, press, textOf, type } from "../test/page"
import { startReceiver, type Receiver } from "../test/receiver"
import { as, call } from "../test/visitor"
import { app, db } from "../test/workspace"
import {
  btapWebhooksAttempt,
  btapWebhooksDelivery,
  btapWebhooksDestination,
  btapWebhooksEvent
} from "./db/better-apps-schema"
import type { InvoiceStatus } from "./db/schema"
import { setInvoiceStatus } from "./invoices.functions"
import { webhookEvents } from "./webhook-events"

let receiver: Receiver
beforeEach(async () => {
  receiver = await startReceiver()
})
afterEach(async () => receiver.close())

/** Adds a webhook the way the form does, and gives back its page and its secret. */
async function addWebhook(input: { url?: string; events?: string[] } = {}) {
  const { status, body } = await call("ada", "POST /webhooks/destinations", {
    url: receiver.url,
    events: ["*"],
    ...input
  })
  expect(status).toBe(201)
  return {
    id: body.destination.id as string,
    page: `/settings/webhooks/${body.destination.id}`,
    secret: body.secret.value as string
  }
}

const queue = {
  type: "cloudflareQueues",
  accountId: "0123456789abcdef0123456789abcdef",
  queueId: "fedcba9876543210fedcba9876543210",
  apiToken: "a-token-for-this-test-only"
}
const queueName = "Cloudflare Queues, queue ID ends in 3210"

/** Adds a queue the way the form does, and gives back its page. */
async function addQueue() {
  const { status, body } = await call("ada", "POST /webhooks/destinations", { queue, events: ["*"] })
  expect(status).toBe(201)
  return { id: body.destination.id as string, page: `/settings/webhooks/${body.destination.id}` }
}

const move = async (id: string, status: InvoiceStatus) =>
  as("ada", async () => setInvoiceStatus({ data: { id, status } }))
const deliver = async () => app.deliverEvents()
const received = async (count: number) => waitFor(() => expect(receiver.requests).toHaveLength(count))
/** The names of the events that the receiver got. */
const typesOf = async (secret: string) => (await receiver.read(secret)).map((event) => event.type)
/** The card under a heading. */
const card = async (heading: string) => {
  const title = await screen.findByRole("heading", { name: heading })
  return within(title.closest<HTMLElement>('[data-slot="card"]')!)
}
const deliveries = async () => (await card("Deliveries")).findAllByRole("button", { expanded: false })
/** The receiver's address, as the pages show it. */
const place = () => receiver.url.replace("http://", "")
/** What a webhook's row in the list says. */
const row = async (name: string) => textOf((await screen.findByRole("link", { name })).closest("li")!)
/** What the page of a webhook says under a label. */
const fact = async (label: string) => textOf((await screen.findByText(label, { selector: "dt" })).nextElementSibling!)
/** Expects someone to be on the page of a webhook, with focus on its name. */
const expectOnPageOf = async (name: string) => {
  const heading = await screen.findByRole("heading", { name, level: 1 })
  await waitFor(() => expect(document.activeElement).toBe(heading))
}

describe("the owner's webhooks", () => {
  it("get what happens to invoices, signed with the secret that's shown once", async () => {
    await openPage("/settings/webhooks", "ada")
    expect(await screen.findByRole("heading", { name: "No webhooks yet" })).toBeDefined()
    await click(screen.getByRole("link", { name: "Add webhook" }))
    await type("Name", "Accounting")
    await type("Address", receiver.url)
    await press("Add webhook")

    const shown = await dialog("Save this secret")
    const secret = textOf(shown.getByText(/^whsec_/))
    await click(shown.getByRole("button", { name: "Copy secret" }))
    expect(await navigator.clipboard.readText()).toBe(secret)
    await click(shown.getByRole("button", { name: "Done" }))
    await waitFor(() => expect(screen.queryByText(secret)).toBeNull())
    await expectOnPageOf("Accounting")
    expect(screen.getByText("On")).toBeDefined()
    expect(await fact("Address")).toBe(receiver.url)
    expect(await fact("Events")).toBe("All events, including ones we add later")
    expect(await fact("Added")).toBe("Nov 6, 2026")

    await move("inv-1009", "paid")
    await received(1)
    expect(await receiver.read(secret)).toMatchObject([
      {
        type: "invoice.paid",
        isTest: false,
        author: { type: "user" },
        data: { invoice: { id: "inv-1009", number: "INV-1009", status: "paid", paidOn: "2026-11-06" } }
      }
    ])
    await load("/settings/webhooks")
    await waitFor(async () =>
      expect(await row("Accounting")).toBe(`Accounting${place()}Events: All eventsLast delivery: just nowOn`)
    )
    expect(document.body.textContent).not.toContain("whsec_")
  })

  it("can have only some events", async () => {
    await openPage("/settings/webhooks/new", "ada")
    await type("Address", receiver.url)
    await click(await screen.findByRole("radio", { name: "Only the ones you choose" }))
    await press("Add webhook")
    expect(await screen.findByText("Choose at least one event.")).toBeDefined()

    await click(screen.getByRole("checkbox", { name: "An invoice is marked as overdue" }))
    await click(screen.getByRole("checkbox", { name: "Someone starts a conversation" }))
    await click(screen.getByRole("checkbox", { name: "Someone starts a conversation" }))
    await press("Add webhook")
    const shown = await dialog("Save this secret")
    const secret = textOf(shown.getByText(/^whsec_/))
    await click(shown.getByRole("button", { name: "Done" }))
    expect(await fact("Events")).toBe("An invoice is marked as overdue")
    await click(screen.getByRole("link", { name: "All webhooks" }))
    expect(await row(place())).toContain("Events: An invoice is marked as overdue")

    await move("inv-1009", "paid")
    await move("inv-1009", "sent")
    await move("inv-1009", "overdue")
    await received(1)
    await deliver()
    expect(await typesOf(secret)).toEqual(["invoice.overdue"])
  })

  it("need an address that works, and say what's wrong beside it", async () => {
    await openPage("/settings/webhooks/new", "ada")
    await press("Add webhook")
    expect(await screen.findByText("Enter an address.")).toBeDefined()
    await type("Address", "ftp://example.com/webhooks")
    await press("Add webhook")
    const field = await screen.findByRole("textbox", { name: /^Address/ })
    await waitFor(() => expect(field.getAttribute("aria-invalid")).toBe("true"))
    expect(screen.getByText(/^Use an address that starts with https/)).toBeDefined()
    await waitFor(() => expect(document.activeElement).toBe(field))
    await type("Address", receiver.url)
    await waitFor(() => expect(field.getAttribute("aria-invalid")).toBeNull())
    expect((await call("ada", "GET /webhooks/destinations")).body.destinations).toEqual([])
  })

  it("can go to a Cloudflare queue, whose token nobody sees again", async () => {
    await openPage("/settings/webhooks/new", "ada")
    await click(await screen.findByRole("radio", { name: "A queue" }))
    expect(screen.queryByRole("textbox", { name: /^Address/ })).toBeNull()
    await click(await screen.findByRole("radio", { name: "Cloudflare Queues" }))
    expect(screen.getByText(/it can read, change, and delete every queue in your account\.$/)).toBeDefined()
    await press("Add webhook")
    expect(await screen.findByText("Enter your Cloudflare account ID.")).toBeDefined()
    expect(screen.getByText("Enter the queue ID.")).toBeDefined()
    expect(screen.getByText("Enter an API token.")).toBeDefined()

    await type("Account ID", queue.accountId)
    await type("Queue ID", "invoices")
    await type("API token", queue.apiToken)
    await press("Add webhook")
    const field = screen.getByRole("textbox", { name: /^Queue ID/ })
    await waitFor(() => expect(field.getAttribute("aria-invalid")).toBe("true"))
    expect(screen.getByText("Copy the queue ID from Cloudflare, not the queue's name.")).toBeDefined()
    await waitFor(() => expect(document.activeElement).toBe(field))
    await type("Queue ID", queue.queueId)
    await press("Add webhook")

    await expectOnPageOf(queueName)
    expect(await screen.findByText("Webhook added")).toBeDefined()
    expect(screen.queryByText("Save this secret")).toBeNull()
    expect(screen.queryByRole("heading", { name: "Secret" })).toBeNull()
    expect(await fact("Account ID")).toBe(queue.accountId)
    expect(await fact("Queue ID")).toBe(queue.queueId)
    await click(screen.getByRole("link", { name: "All webhooks" }))
    await waitFor(async () =>
      expect(await row(queueName)).toBe(`${queueName}Events: All eventsLast delivery: none yetOn`)
    )
    const { destinations } = (await call("ada", "GET /webhooks/destinations")).body
    expect(destinations).toMatchObject([{ url: null, queue: { accountId: queue.accountId, queueId: queue.queueId } }])
    expect(JSON.stringify(destinations)).not.toContain(queue.apiToken)
  })

  it("can change a queue, with a new token when it's another one", async () => {
    const { id, page } = await addQueue()
    await openPage(page, "ada")
    await click(await screen.findByRole("link", { name: "Edit" }))
    await click(await screen.findByRole("radio", { name: "Only the ones you choose" }))
    await click(await screen.findByRole("checkbox", { name: "An invoice is paid" }))
    await press("Save changes")
    await expectOnPageOf(queueName)
    expect(await screen.findByText("Changes saved")).toBeDefined()
    const read = async () => (await call("ada", `GET /webhooks/destinations/${id}`)).body.destination
    expect(await read()).toMatchObject({ events: ["invoice.paid"], queue: { queueId: queue.queueId } })

    const otherId = "f".repeat(32)
    await click(await screen.findByRole("link", { name: "Edit" }))
    await type("Queue ID", otherId)
    await press("Save changes")
    const token = screen.getByLabelText(/^New API token/)
    await waitFor(() => expect(token.getAttribute("aria-invalid")).toBe("true"))
    expect(screen.getByText("Copy the whole API token from Cloudflare.")).toBeDefined()
    await type("New API token", queue.apiToken)
    await press("Save changes")
    await expectOnPageOf("Cloudflare Queues, queue ID ends in ffff")
    expect(await read()).toMatchObject({ queue: { queueId: otherId } })
  })

  it("say when one couldn't be added", async () => {
    await openPage("/settings/webhooks/new", "ada")
    await type("Address", receiver.url)
    const connection = lose("POST", /\/destinations$/)
    await press("Add webhook")
    expect(await screen.findByRole("alert")).toBeDefined()
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: /^Address/ }).value).toBe(receiver.url)
    connection.mend()
    await press("Add webhook")
    await dialog("Save this secret")
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("can load again after they couldn't", async () => {
    const connection = lose("GET", /\/destinations/)
    await openPage("/settings/webhooks", "ada")
    expect(await screen.findByRole("alert")).toBeDefined()
    connection.mend()
    await press("Try again")
    expect(await screen.findByRole("heading", { name: "No webhooks yet" })).toBeDefined()
  })
})

describe("a webhook's page", () => {
  it("sends a test, and shows what was sent with every try", async () => {
    const { page, secret } = await addWebhook()
    await openPage(page, "ada")
    expect(await screen.findByRole("heading", { name: place() })).toBeDefined()
    expect(await screen.findByRole("heading", { name: "Nothing sent yet" })).toBeDefined()
    await press("Send test")
    expect(await screen.findByText(/^Answered 200 in \d+ ms$/, { selector: "output" })).toBeDefined()
    expect(await receiver.read(secret)).toMatchObject([{ type: "webhook.test", isTest: true }])

    const [sent] = await deliveries()
    expect(textOf(sent!)).toMatch(/^DeliveredA testAccepted in \d+ msjust now$/)
    await click(sent!)
    expect(await screen.findByText(/"isTest": true/)).toBeDefined()
    const tries = await screen.findByRole("list", { name: "Tries, the latest first" })
    expect(itemsIn(tries)).toEqual([expect.stringMatching(/^Answered 200 in \d+ ms.+ok$/)])

    receiver.answerWith(500)
    vi.setSystemTime(Date.now() + 10 * 60_000)
    await press("Send again")
    await received(2)
    await waitFor(() =>
      expect(itemsIn(screen.getByRole("list", { name: "Tries, the latest first" }))[0]).toMatch(/^Answered 500/)
    )
    // It arrived the first time, so the refusal is no delivery.
    expect(await screen.findByText(/^Sent again\. Answered 500 in \d+ ms$/)).toBeDefined()
    await click(screen.getByRole("link", { name: "All webhooks" }))
    await waitFor(async () => expect(await row(place())).toMatch(/Last delivery: 10 minutes agoOn$/))
  })

  it("sends a test with the example of an event", async () => {
    const { page, secret } = await addWebhook()
    await openPage(page, "ada")
    await click(await screen.findByRole("combobox", { name: "Event" }))
    await click(await screen.findByRole("option", { name: "An invoice is paid" }))
    await press("Send test")
    await received(1)
    expect(await receiver.read(secret)).toMatchObject([
      { type: "invoice.paid", isTest: true, data: { invoice: { number: "INV-1001" } } }
    ])
    // Its invoice is made up, so there's none to open.
    const [sent] = await deliveries()
    expect(textOf(sent!)).toMatch(/^DeliveredAn invoice is paid TestAccepted in/)
    await click(sent!)
    await screen.findByRole("button", { name: "Send again" })
    expect(screen.queryByRole("link", { name: /^Open INV/ })).toBeNull()
  })

  it("says which invoice each event is about, and leads to it", async () => {
    const { page } = await addWebhook()
    await move("inv-1009", "paid")
    await received(1)
    await call("grace", "POST /comments/threads", {
      subjectType: "invoice",
      subjectId: "inv-1009",
      comment: { text: "Thank you!" }
    })
    await deliver()
    await received(3)
    await openPage(page, "ada")
    await waitFor(async () =>
      expect((await deliveries()).map((each) => textOf(each).replace(/Accepted.*/, "")).sort()).toEqual([
        "DeliveredAn invoice is paid INV-1009",
        "DeliveredSomeone starts a conversation INV-1009",
        "DeliveredSomeone writes a comment INV-1009"
      ])
    )
    await click((await deliveries())[0]!)
    await click(await screen.findByRole("link", { name: "Open INV-1009" }))
    await waitFor(() => expect(window.location.pathname).toBe("/invoices/inv-1009"))
  })

  it("says what its system doesn't accept, and when it's tried again", async () => {
    const { page } = await addWebhook()
    receiver.answerWith(503)
    await move("inv-1009", "paid")
    await received(1)
    await openPage(page, "ada")
    expect(await screen.findByText("Your system isn’t accepting events")).toBeDefined()
    expect(
      screen.getByText(
        /^Nothing has arrived since \S+ [AP]M UTC, and 1 event is waiting\. Next try: \S+ [AP]M UTC\. We’ll pause/
      )
    ).toBeDefined()
    expect(screen.getByText("Failing")).toBeDefined()
    expect(await screen.findByText(/^Answered 503 in \d+ ms\. Next try: \d+:\d\d [AP]M UTC$/)).toBeDefined()

    await click(screen.getByRole("link", { name: "Delivered" }))
    expect(await screen.findByRole("heading", { name: "Nothing delivered yet" })).toBeDefined()
    expect(window.location.search).toBe("?status=delivered")
    await click(screen.getByRole("link", { name: "Waiting 1" }))
    expect(await deliveries()).toHaveLength(1)
    await press("Send test")
    await received(2)
    // A test isn't something that the system misses.
    expect(await screen.findByRole("link", { name: "Failed" })).toBeDefined()

    vi.setSystemTime(Date.now() + 2 * 60_000)
    await deliver()
    await received(3)
    await openPage(page, "ada")
    expect(
      await screen.findByText(/^Answered 503 in \d+ ms\. Tried 2 times\. Next try: \d+:\d\d [AP]M UTC$/)
    ).toBeDefined()
    await db.update(btapWebhooksDelivery).set({ status: "failed", nextAttemptTime: null })
    await move("inv-1009", "sent")
    await deliver()
    await load("/settings/webhooks")
    await waitFor(async () =>
      expect(await row(place())).toMatch(/Last delivery: none since \d+:\d\d [AP]M UTC1 waiting, 1 failedFailing$/)
    )
  })

  it("says when Cloudflare refuses the token of a queue, and leads to where a new one goes", async () => {
    const { id, page } = await addQueue()
    // It waits while the webhook is paused, so nothing here asks Cloudflare.
    await call("ada", `PATCH /webhooks/destinations/${id}`, { status: "paused" })
    await move("inv-1009", "paid")
    await deliver()
    const [waiting] = await db.select().from(btapWebhooksDelivery)
    const startTime = new Date(Date.now() + 1000)
    await db.insert(btapWebhooksAttempt).values({
      id: crypto.randomUUID(),
      deliveryId: waiting!.id,
      startTime,
      durationMs: 60,
      statusCode: 401
    })
    // More than a page of others came after it, and none of those was tried yet.
    const [event] = await db.select().from(btapWebhooksEvent)
    const later = Array.from({ length: 60 }, (_, index) => `later_${index}`)
    await db.insert(btapWebhooksEvent).values(later.map((eventId) => ({ ...event!, id: eventId })))
    await db.insert(btapWebhooksDelivery).values(
      later.map((eventId) => ({
        ...waiting!,
        id: crypto.randomUUID(),
        eventId,
        createdAt: new Date(waiting!.createdAt.getTime() + 500)
      }))
    )
    await db.update(btapWebhooksDestination).set({ statusReason: "failing", failingSince: startTime })

    await openPage(page, "ada")
    expect(await screen.findByText("Cloudflare no longer accepts the API token")).toBeDefined()
    await click(screen.getByRole("link", { name: "Enter a new one" }))
    const token = await screen.findByLabelText(/^New API token/)
    await waitFor(() => expect(document.activeElement).toBe(token))
  })

  it("can be paused, turned on again, and removed", async () => {
    const { page, secret } = await addWebhook()
    await openPage(page, "ada")
    await press("Pause")
    expect(await screen.findByText("New events wait until you turn it on.")).toBeDefined()
    await move("inv-1009", "paid")
    await deliver()
    expect(receiver.requests).toEqual([])
    await openPage(page, "ada")
    expect(await screen.findByText(/^1 event is waiting, and new ones wait too\./)).toBeDefined()

    // It goes out right away, and not when the app next looks at what's due.
    await press("Turn on")
    await screen.findByRole("button", { name: "Pause" })
    await received(1)
    expect(await typesOf(secret)).toEqual(["invoice.paid"])

    await press("Remove")
    await click((await dialog("Remove this webhook?")).getByRole("button", { name: "Remove webhook" }))
    expect(await screen.findByRole("heading", { name: "No webhooks yet" })).toBeDefined()
    expect(window.location.pathname).toBe("/settings/webhooks")
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Webhooks" })))
  })

  it("changes its name, address and events", async () => {
    const { page } = await addWebhook({ url: "https://old.example.com/", events: ["invoice.sent"] })
    await openPage(page, "ada")
    await click(await screen.findByRole("link", { name: "Edit" }))
    await type("Name", "Accounting")
    const sent = await screen.findByRole("checkbox", { name: "An invoice is marked as sent" })
    expect(sent.getAttribute("aria-checked")).toBe("true")
    await type("Address", receiver.url)
    await click(await screen.findByRole("radio", { name: "All events, including ones we add later" }))
    await press("Save changes")
    await expectOnPageOf("Accounting")
    const read = async () => (await call("ada", "GET /webhooks/destinations")).body.destinations
    expect(await read()).toMatchObject([{ description: "Accounting", url: receiver.url, events: ["*"] }])

    // Without a name, it's called after its address again.
    await click(await screen.findByRole("link", { name: "Edit" }))
    await type("Name", "")
    await press("Save changes")
    await expectOnPageOf(place())
  })

  it("keeps everything when a change is cancelled", async () => {
    const { page } = await addWebhook()
    await openPage(`${page}/edit`, "ada")
    await type("Name", "Accounting")
    await click(screen.getByRole("link", { name: "Cancel" }))
    expect(await screen.findByRole("heading", { name: place() })).toBeDefined()
  })

  it("makes a new secret, and the earlier one works until it's removed", async () => {
    const { page, secret } = await addWebhook()
    await openPage(page, "ada")
    await press("Create a new secret")
    await click((await dialog("Create a new secret?")).getByRole("button", { name: "Create new secret" }))
    const shown = await dialog("Save this secret")
    const latest = textOf(shown.getByText(/^whsec_/))
    await click(shown.getByRole("button", { name: "Done" }))
    await press("Send test")
    await received(1)
    expect(await typesOf(secret)).toEqual(await typesOf(latest))

    await press("Remove earlier secret")
    await click((await dialog("Remove the earlier secret?")).getByRole("button", { name: "Remove secret" }))
    await waitFor(() => expect(screen.queryByRole("button", { name: "Remove earlier secret" })).toBeNull())
    await waitFor(() => expect(document.activeElement?.textContent).toBe("Secret"))
    receiver.requests.length = 0
    await press("Send test")
    await received(1)
    await expect(receiver.read(secret)).rejects.toThrow("wasn't signed with this secret")
    expect(await typesOf(latest)).toEqual(["webhook.test"])
  })

  it.each([
    {
      to: "system",
      status: "paused",
      statusReason: "failing",
      text: /^We paused this webhook because nothing arrived/
    },
    { to: "system", status: "disabled", statusReason: "gone", text: /^We turned it off because your system says/ },
    { to: "queue", status: "paused", statusReason: "failing", text: /^We paused this webhook because nothing arrived/ },
    { to: "queue", status: "disabled", statusReason: "gone", text: /^We turned it off because Cloudflare says/ }
  ] as const)("says why it's $status when nobody did that to a $to", async ({ to, text, ...change }) => {
    const { page } = to === "queue" ? await addQueue() : await addWebhook()
    await db.update(btapWebhooksDestination).set(change)
    await openPage(page, "ada")
    expect(await screen.findByText(text)).toBeDefined()
    await press("Turn on")
    await screen.findByRole("button", { name: "Pause" })
    expect(screen.queryByText(text)).toBeNull()
  })

  it.each(["", "/edit"])("isn't there for an address that nobody has%s", async (end) => {
    await openPage(`/settings/webhooks/7f1f2a52-0000-4000-8000-000000000000${end}`, "ada")
    expect(await screen.findByText(/^We can’t find this webhook\./)).toBeDefined()
    await click(screen.getByRole("link", { name: "All webhooks" }))
    expect(await screen.findByRole("heading", { name: "Webhooks" })).toBeDefined()
  })
})

describe("everyone else", () => {
  it("sees that only the owner can manage them", async () => {
    const { page } = await addWebhook()
    for (const [address, said] of [
      ["/settings/webhooks", "Only your organization’s owner can manage webhooks."],
      ["/settings/webhooks/new", "Only your organization’s owner can manage webhooks."],
      [page, "We can’t find this webhook. It was removed, or only your organization’s owner can see it."],
      [`${page}/edit`, "We can’t find this webhook. It was removed, or only your organization’s owner can see it."]
    ] as const) {
      await openPage(address, "alan")
      expect(await screen.findByText(said)).toBeDefined()
      expect(document.body.textContent).not.toContain(place())
      expect(screen.queryByRole("button", { name: /webhook|test/i })).toBeNull()
      expect(screen.queryByRole("link", { name: "Add webhook" })).toBeNull()
    }
  })

  it("signs in first, and comes back", async () => {
    await openPage("/settings/webhooks", null)
    expect(window.location.search).toBe("?redirect=%2Fsettings%2Fwebhooks")
  })
})

it("offers events that exist", async () => {
  const { body } = await call("ada", "GET /webhooks/event-types")
  const offered = (body.eventTypes as { type: string }[]).map((eventType) => eventType.type)
  expect(offered.toSorted()).toEqual(Object.keys(webhookEvents).toSorted())
})
