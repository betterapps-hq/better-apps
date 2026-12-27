// An organization's domains: Ada adds, checks and removes them, and everyone else sees them.
import { screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vite-plus/test"
import { hold, lose } from "../test/network"
import { click, dialog, labeled, openPage, press, textOf, type } from "../test/page"
import { shareInvoice } from "../test/steps"
import { call } from "../test/visitor"

/** One domain in the list. */
const domain = async (hostname: string) => within(await screen.findByRole("article", { name: hostname }))

const hostnames = () =>
  screen.queryAllByRole("article").map((article) => within(article).getByRole("heading").textContent)

async function addDomain(domain: { kind: "subdomain"; label: string } | { kind: "custom"; hostname: string }) {
  const { status, body } = await call("ada", "POST /domains", domain)
  expect(status).toBe(201)
  return body.domain as { id: string; hostname: string }
}

/** Lets the minutes pass that a check waits after the one before it. */
const waitToCheck = () => void vi.setSystemTime(Date.now() + 10 * 60_000)

/** Adds a domain Ada owns, whose records are found and then its certificate. */
async function addReady(hostname: string) {
  const { id } = await addDomain({ kind: "custom", hostname })
  waitToCheck()
  await call("ada", `POST /domains/${id}/checks`, {})
  waitToCheck()
  expect((await call("ada", `POST /domains/${id}/checks`, {})).body).toMatchObject({ domain: { status: "active" } })
}

async function checkAgain(hostname: string) {
  waitToCheck()
  await press(`Check now ${hostname}`)
}

describe("adding a domain", () => {
  it("makes a subdomain ready at once, and links open on it", async () => {
    await openPage("/settings/domains", "ada")
    expect(await screen.findByRole("heading", { name: "No domains yet" })).toBeDefined()
    expect(screen.getByText("Add a subdomain or a domain you own.")).toBeDefined()
    await type("Subdomain", "Acme")
    await press("Add domain")

    expect(await screen.findByText("acme.better-invoices.localhost added")).toBeDefined()
    const added = await domain("acme.better-invoices.localhost")
    expect(added.getByText("Ready")).toBeDefined()
    expect(added.getByText("Primary")).toBeDefined()
    expect(added.queryByRole("button", { name: /^Check/ })).toBeNull()
    expect(screen.getByLabelText<HTMLInputElement>(labeled("Subdomain")).value).toBe("")
    expect(new URL((await shareInvoice("inv-1013", "view")).address).host).toBe("acme.better-invoices.localhost")
  })

  it("asks for DNS records for a domain Ada owns, and has it ready once they're found", async () => {
    await openPage("/settings/domains", "ada")
    await click(await screen.findByRole("radio", { name: "Domain you own" }))
    await type("Domain", "links.acme.com")
    await press("Add domain")
    expect(await screen.findByText("links.acme.com added")).toBeDefined()

    const added = await domain("links.acme.com")
    expect(added.getByText("Pending")).toBeDefined()
    const records = within(added.getByRole("region", { name: "DNS records for links.acme.com" }))
    const routing = records.getByText("Points the domain at us. Required.").closest("li")!
    expect(textOf(routing)).toBe(
      "CNAMENot checkedPoints the domain at us. Required.Namelinks.acme.comValuecustomers.better-invoices.localhost"
    )

    await checkAgain("links.acme.com")
    expect(await screen.findByText("Checked links.acme.com")).toBeDefined()
    expect(within(routing).getByText("Found")).toBeDefined()
    expect(added.getByText(/^Last checked/).textContent).toContain("Last checked Nov 6, 2026, 12:10 PM UTC.")

    await checkAgain("links.acme.com")
    expect(await screen.findByText("links.acme.com is ready")).toBeDefined()
    expect(added.getByText("Ready")).toBeDefined()
    expect(added.queryByRole("region")).toBeNull()
  })

  it("copies a DNS record's name and value, or says to do it by hand", async () => {
    await addDomain({ kind: "custom", hostname: "links.acme.com" })
    await openPage("/settings/domains", "ada")
    await press("Copy CNAME record value")
    expect(await screen.findByText("CNAME record value copied")).toBeDefined()
    expect(await navigator.clipboard.readText()).toBe("customers.better-invoices.localhost")

    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("Not allowed"))
    await press("Copy CNAME record name")
    expect(await screen.findByText("Couldn’t copy the CNAME record name. Select it and copy it instead.")).toBeDefined()
    writeText.mockRestore()
  })

  it("says why a name isn't taken, beside its field, until the kind changes", async () => {
    await openPage("/settings/domains", "ada")
    await type("Subdomain", "acme widgets")
    await press("Add domain")
    const field = screen.getByLabelText(labeled("Subdomain"))
    await waitFor(() => expect(field.getAttribute("aria-invalid")).toBe("true"))
    const reason = document.getElementById(field.getAttribute("aria-describedby")!.split(" ")[0]!)
    expect(reason?.textContent).toBe("Use only letters, numbers and hyphens.")
    expect(field).toHaveProperty("value", "acme widgets")
    await waitFor(() => expect(document.activeElement).toBe(field))

    await click(screen.getByRole("radio", { name: "Domain you own" }))
    await waitFor(() => expect(screen.getByLabelText(labeled("Domain")).getAttribute("aria-invalid")).toBeNull())
    expect(hostnames()).toEqual([])
  })

  it("asks for a name before it sends anything, and says when the server can't be reached", async () => {
    await openPage("/settings/domains", "ada")
    await press("Add domain")
    expect(await screen.findByText("Enter a subdomain.")).toBeDefined()
    expect(document.activeElement).toBe(screen.getByLabelText(labeled("Subdomain")))

    await type("Subdomain", "acme")
    expect(screen.queryByText("Enter a subdomain.")).toBeNull()
    const connection = lose("POST", /\/domains$/)
    await press("Add domain")
    expect((await screen.findByRole("alert")).textContent).toBe("The server couldn't be reached.")
    expect(screen.getByLabelText(labeled("Subdomain")).getAttribute("aria-invalid")).toBeNull()
    connection.mend()
    await press("Add domain")
    await domain("acme.better-invoices.localhost")
    expect(screen.queryByRole("alert")).toBeNull()

    await click(screen.getByRole("radio", { name: "Domain you own" }))
    await press("Add domain")
    expect(await screen.findByText("Enter a domain.")).toBeDefined()
  })

  it("adds one domain, however often the button is pressed", async () => {
    await openPage("/settings/domains", "ada")
    await type("Subdomain", "acme")
    const requests = hold("POST", /\/domains$/)
    await press("Add domain")
    await press("Adding domain")
    requests.letGo()

    await domain("acme.better-invoices.localhost")
    expect(requests.count).toBe(1)
  })
})

describe("a domain in the list", () => {
  it("becomes the primary one, which links use from then on", async () => {
    await addDomain({ kind: "subdomain", label: "acme" })
    await addReady("go.acme.com")
    await openPage("/settings/domains", "ada")
    expect((await domain("acme.better-invoices.localhost")).getByText("Primary")).toBeDefined()
    await press("Make primary go.acme.com")

    expect(await screen.findByText("go.acme.com is now the primary domain")).toBeDefined()
    expect((await domain("go.acme.com")).getByText("Primary")).toBeDefined()
    expect((await domain("acme.better-invoices.localhost")).queryByText("Primary")).toBeNull()
    // The button is gone, so the focus is on the domain's name.
    expect(document.activeElement?.textContent).toBe("go.acme.com")
    expect(new URL((await shareInvoice("inv-1013", "view")).address).host).toBe("go.acme.com.better-invoices.localhost")
  })

  it("is removed once that's confirmed, with what it means for links", async () => {
    await addDomain({ kind: "subdomain", label: "acme" })
    await addReady("go.acme.com")
    await openPage("/settings/domains", "ada")
    await press("Remove acme.better-invoices.localhost")
    const primary = await dialog("Remove acme.better-invoices.localhost?")
    expect(primary.getByText(/^It’s the primary domain, so links will use another ready domain/)).toBeDefined()
    await click(primary.getByRole("button", { name: "Cancel" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(hostnames()).toHaveLength(2)

    await press("Remove go.acme.com")
    const other = await dialog("Remove go.acme.com?")
    expect(other.getByText("Links on it will stop working. You can add it again later.")).toBeDefined()
    await click(other.getByRole("button", { name: "Remove domain" }))
    expect(await screen.findByText("go.acme.com removed")).toBeDefined()
    expect(hostnames()).toEqual(["acme.better-invoices.localhost"])
    await waitFor(() => expect(document.activeElement?.textContent).toBe("Your domains"))
  })

  it("keeps an alert about what failed until something works", async () => {
    await addDomain({ kind: "subdomain", label: "acme" })
    await addReady("go.acme.com")
    await addDomain({ kind: "custom", hostname: "links.acme.com" })
    await openPage("/settings/domains", "ada")
    await domain("links.acme.com")
    const change = lose("PATCH", /\/domains\//)
    const removal = lose("DELETE", /\/domains\//)
    const check = lose("POST", /\/domains\//)
    await checkAgain("links.acme.com")
    expect(await screen.findByText("links.acme.com couldn’t be checked")).toBeDefined()
    await press("Make primary go.acme.com")
    expect(await screen.findByText("go.acme.com couldn’t be made primary")).toBeDefined()
    expect(screen.queryByText("links.acme.com couldn’t be checked")).toBeNull()
    await press("Remove acme.better-invoices.localhost")
    await click((await dialog("Remove acme.better-invoices.localhost?")).getByRole("button", { name: "Remove domain" }))
    expect(await screen.findByText("acme.better-invoices.localhost couldn’t be removed")).toBeDefined()

    for (const trouble of [change, removal, check]) {
      trouble.mend()
    }
    await press("Make primary go.acme.com")
    await waitFor(() => expect(screen.queryByText("acme.better-invoices.localhost couldn’t be removed")).toBeNull())
  })
})

it("shows everyone else the domains, without a way to change them", async () => {
  await openPage("/settings/domains", "alan")
  expect(await screen.findByText("Only your organization’s owner can add or change domains.")).toBeDefined()
  expect(screen.getByText("Your organization’s owner hasn’t added any.")).toBeDefined()

  await addDomain({ kind: "custom", hostname: "links.acme.com" })
  await openPage("/settings/domains", "alan")
  expect((await domain("links.acme.com")).queryAllByRole("button", { name: /^(Check|Make|Remove)/ })).toEqual([])
  expect(screen.queryByRole("button", { name: "Add domain" })).toBeNull()
})

it("sends someone who isn't signed in to sign in, and back", async () => {
  await openPage("/settings/domains", null)

  expect(await screen.findByRole("heading", { name: "Sign in to Better Invoices" })).toBeDefined()
  expect(window.location.search).toBe("?redirect=%2Fsettings%2Fdomains")
})

it("can load the domains again after they couldn't", async () => {
  const connection = lose("GET", /\/domains$/)
  await openPage("/settings/domains", "ada")
  expect(await screen.findByRole("alert")).toBeDefined()
  connection.mend()
  await press("Try again")

  expect(await screen.findByRole("heading", { name: "No domains yet" })).toBeDefined()
})
