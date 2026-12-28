// An organization's own Stripe account: Ada connects it, and sees what comes in.
import { screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vite-plus/test"
import { lose } from "../test/network"
import { click, dialog, keys, load, openPage, press, textOf, type } from "../test/page"
import { approve, connectStripe } from "../test/steps"
import { payment, stripeSecret } from "../test/stripe"
import { as, browserOf, call } from "../test/visitor"
import { getInvoice, setInvoiceStatus } from "./invoices.functions"

const settings = "/settings/webhooks"
const pageOf = ({ id }: { id: string }) => `${settings}/connections/${id}`

/** Has a payment for INV-1009 come in at an address. */
const pay = async (path: string, paid: Partial<Parameters<typeof payment>[0]> = {}, secret = stripeSecret) =>
  (await browserOf(null).send(path, await payment({ invoice: "INV-1009", amount: 77_015, ...paid }, secret))).status

const payments = async () => screen.findAllByRole("button", { name: /^A payment/ })
const field = async () => screen.findByLabelText<HTMLInputElement>(/^(?:New s|S)igning secret/)

describe("the owner's Stripe account", () => {
  it("is connected in two steps, and marks an invoice as paid", async () => {
    await openPage(settings, "ada")
    expect(await screen.findByRole("heading", { name: "Stripe isn’t connected" })).toBeDefined()
    await press("Connect Stripe")
    expect(await screen.findByRole("heading", { name: "Finish connecting Stripe" })).toBeDefined()
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Stripe" })))
    expect(screen.getByText("Needs its secret")).toBeDefined()

    await press("Copy the address")
    const address = new URL(await navigator.clipboard.readText())
    expect(address.pathname).toMatch(/^\/api\/apps\/webhooks\/connections\/[\w-]+\/received-events$/)
    await type("Signing secret", stripeSecret)
    await press("Save secret")
    expect(await screen.findByText("Nothing received yet")).toBeDefined()
    expect((await field()).value).toBe("")
    expect(document.body.textContent).not.toContain(stripeSecret)

    expect(await pay(address.pathname)).toBe(200)
    await load(window.location.pathname)
    expect(await screen.findByText("Working")).toBeDefined()
    const [paid] = await payments()
    expect(textOf(paid!)).toMatch(/^A paymentRecorded/)
    await click(paid!)
    expect(await screen.findByText(/"invoice": "INV-1009"/)).toBeDefined()
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull()

    await load("/invoices/inv-1009")
    const timeline = within((await screen.findByRole("heading", { name: "Timeline" })).closest("section")!)
    expect(timeline.getByText("Paid")).toBeDefined()
    await load(settings)
    const listed = within(await screen.findByRole("article", { name: "Stripe" }))
    expect(listed.getByText("Working")).toBeDefined()
    expect(screen.getByRole("button", { name: "Connect another account" })).toBeDefined()
  })

  it("says why a payment didn't count, and takes it once that's fixed", async () => {
    const connection = await connectStripe(stripeSecret)
    const draft = (await as("ada", async () => getInvoice({ data: { id: "inv-1013" } })))!
    await pay(connection.path, { invoice: draft.number, amount: draft.amount })
    await openPage(pageOf(connection), "ada")
    expect(await screen.findByText("INV-1013 is still a draft.")).toBeDefined()
    const [paid] = await payments()
    expect(textOf(paid!)).toMatch(/^A paymentNot recorded/)
    paid!.focus()
    await keys("{Enter}")
    await screen.findByRole("button", { name: "Try again" })
    await approve(draft.id)
    await as("ada", async () => setInvoiceStatus({ data: { id: draft.id, status: "sent" } }))
    await press("Try again")
    await waitFor(() => expect(screen.queryByText("INV-1013 is still a draft.")).toBeNull())
    expect(textOf((await payments())[0]!)).toMatch(/^A paymentRecorded/)
    expect((await as("ada", async () => getInvoice({ data: { id: draft.id } })))?.status).toBe("paid")
  })

  it("says when it can't be connected, or what's there can't load", async () => {
    await openPage(settings, "ada")
    const adding = lose("POST", /\/connections$/)
    await press("Connect Stripe")
    expect(await screen.findByRole("alert")).toBeDefined()
    adding.mend()
    const reading = lose("GET", /\/connections/)
    await load(settings)
    expect(await screen.findByRole("alert")).toBeDefined()
    reading.mend()
    await press("Try again")
    expect(await screen.findByRole("heading", { name: "Stripe isn’t connected" })).toBeDefined()
  })
})

describe("the secret", () => {
  it("has to be there, and says beside it what's wrong", async () => {
    await openPage(pageOf(await connectStripe()), "ada")
    await press("Save secret")
    expect(await screen.findByText("Paste the secret.")).toBeDefined()
    await type("Signing secret", "s".repeat(1001))
    await press("Save secret")
    const secret = await field()
    await waitFor(() => expect(secret.getAttribute("aria-invalid")).toBe("true"))
    await waitFor(() => expect(document.activeElement).toBe(secret))
    expect(screen.getByText("Needs its secret")).toBeDefined()
  })

  it("can be the wrong one, and the page says so until the right one is there", async () => {
    const connection = await connectStripe("whsec_of_another")
    expect(await pay(connection.path)).toBe(401)
    await openPage(pageOf(connection), "ada")
    expect(await screen.findByText(/^The last thing we got wasn’t signed with this secret/)).toBeDefined()
    expect(screen.getByText("Not working")).toBeDefined()
    await type("New signing secret", stripeSecret)
    await press("Replace secret")
    expect(await screen.findByText("Nothing received yet")).toBeDefined()
    expect(screen.queryByText(/^The last thing we got/)).toBeNull()
    expect(await pay(connection.path)).toBe(200)
  })

  it("can be replaced, and the earlier one works until it's removed", async () => {
    const connection = await connectStripe("whsec_earlier")
    await openPage(pageOf(connection), "ada")
    vi.setSystemTime(Date.now() + 1000)
    await type("New signing secret", stripeSecret)
    await press("Replace secret")
    await screen.findByRole("button", { name: "Remove earlier secret" })
    expect(await pay(connection.path, { invoice: "INV-1" }, "whsec_earlier")).toBe(200)

    await press("Remove earlier secret")
    await click((await dialog("Remove the earlier secret?")).getByRole("button", { name: "Remove secret" }))
    await waitFor(() => expect(screen.queryByRole("button", { name: "Remove earlier secret" })).toBeNull())
    await waitFor(async () => expect(document.activeElement).toBe(await field()))
    expect(await pay(connection.path, { id: "evt_2" }, "whsec_earlier")).toBe(401)
  })
})

describe("the page of a connection", () => {
  it("disconnects it, and goes back to all webhooks", async () => {
    const connection = await connectStripe(stripeSecret)
    await openPage(pageOf(connection), "ada")
    await press("Disconnect")
    await click((await dialog("Disconnect Stripe?")).getByRole("button", { name: "Disconnect Stripe" }))
    expect(await screen.findByRole("heading", { name: "Stripe isn’t connected" })).toBeDefined()
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Webhooks" })))
    expect(await pay(connection.path)).toBe(404)
  })

  it("is only for the owner", async () => {
    const connection = await connectStripe(stripeSecret)
    await openPage(pageOf(connection), "alan")
    expect(await screen.findByText(/^We can’t find this connection\./)).toBeDefined()
    expect(document.body.textContent).not.toContain(connection.path)
    await click(screen.getByRole("link", { name: "All webhooks" }))
    expect(await screen.findByText("Only your organization’s owner can manage webhooks.")).toBeDefined()
    expect((await call("alan", "GET /webhooks/connections")).status).toBe(403)
  })
})
