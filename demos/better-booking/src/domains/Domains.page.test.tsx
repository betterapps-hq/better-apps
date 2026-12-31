import { screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it } from "vite-plus/test"
import { labelled } from "../../test/labelled"
import { choose, click, openPage, pickFrom, press, rowsOf, type } from "../../test/page"
import { stopTheClock } from "../../test/stopTheClock"
import { openStudio } from "../../test/studio"

stopTheClock()

/** Adds a domain on the page. Its records are in the DNS once the studio's events went out. */
async function addDomain(hostname: string) {
  await press("Add domain")
  const dialog = await screen.findByRole("dialog", { name: "Add a domain" })
  await type("Domain", hostname)
  await click(within(dialog).getByRole("button", { name: "Add domain" }))
  await screen.findByRole("heading", { level: 2, name: hostname })
}

const statuses = async (hostname: string) => (await rowsOf(`DNS records for ${hostname}`)).map((cells) => cells.at(-1))

describe("an organization's domains", () => {
  it("take bookings at their own address once their records are found", async () => {
    const studio = await openStudio()
    await openPage(studio, "/domains", "ada")
    expect(await screen.findByText(/^No domains yet/)).toBeTruthy()

    await addDomain("book.example.com")
    expect(new Set(await statuses("book.example.com"))).toEqual(new Set(["Not found"]))
    expect(screen.getByText(/^Not checked yet\./)).toBeTruthy()

    // The first check proves whose it is, and the next finds it ready.
    await studio.app.deliverEvents()
    await press("Check now book.example.com")
    await screen.findByText("Checked book.example.com")
    await studio.goTo("2027-01-04T08:10")
    await openPage(studio, "/domains", "ada")
    if (screen.queryByRole("button", { name: "Check now book.example.com" })) {
      await press("Check now book.example.com")
    }

    expect(await screen.findByText("Ready")).toBeTruthy()
    expect(screen.getByText("Your booking pages and short links use this address.")).toBeTruthy()
    expect(await studio.linkHosts.hosts.origin({ orgId: studio.orgId })).toBe(
      "http://book.example.com.booking.localhost"
    )
  })

  it("start with a free address, one for each organization", async () => {
    const studio = await openStudio()
    await openPage(studio, "/domains", "ada")
    await press("Add domain")
    await choose("A free address")
    await screen.findByLabelText(labelled("Name"))
    await type("Name", "hollis-street")
    await click(within(screen.getByRole("dialog")).getByRole("button", { name: "Add domain" }))

    expect(await screen.findByRole("heading", { level: 2, name: "hollis-street.booking.localhost" })).toBeTruthy()
    expect(screen.getByText("Ready")).toBeTruthy()

    await press("Add domain")
    expect((await screen.findByRole("radio", { name: "A free address" })).getAttribute("aria-disabled")).toBe("true")
    expect(screen.getByText("You already have hollis-street.booking.localhost. Remove it to use another.")).toBeTruthy()
  })

  it("say why an address can’t be added", async () => {
    await openPage(await openStudio(), "/domains", "ada")
    await press("Add domain")
    await screen.findByLabelText(labelled("Domain"))
    await type("Domain", "not a domain")
    await click(within(screen.getByRole("dialog")).getByRole("button", { name: "Add domain" }))
    expect(await within(screen.getByRole("dialog")).findByRole("alert")).toBeTruthy()
    expect(screen.getByLabelText(labelled("Domain")).getAttribute("aria-invalid")).toBe("true")
  })

  it("change which one new links use, and are removed once someone says so", async () => {
    const studio = await openStudio()
    const { domains } = studio.app.api
    await domains.add({ kind: "custom", hostname: "book.example.com" }, studio.as("ada"))
    await studio.app.deliverEvents()
    await studio.goTo("2027-01-04T09:00")
    await studio.goTo("2027-01-04T10:00")
    await domains.add({ kind: "subdomain", label: "hollis" }, studio.as("ada"))
    await openPage(studio, "/domains", "ada")
    await screen.findByRole("heading", { level: 2, name: "book.example.com" })

    const other = (await screen.findByRole("button", { name: /^Make primary: / })).getAttribute("aria-label")!
    const hostname = other.replace("Make primary: ", "")
    await press(other)
    await screen.findByText(`New links use ${hostname}`)
    expect(await studio.linkHosts.hosts.origin({ orgId: studio.orgId })).toContain(hostname)

    await pickFrom(`More for ${hostname}`, "Remove")
    await press("Remove domain")
    await waitFor(() => expect(screen.queryByRole("heading", { level: 2, name: hostname })).toBeNull())
    expect(await studio.linkHosts.hosts.origin({ orgId: studio.orgId })).not.toContain(hostname)
  })

  it("are copied with their records", async () => {
    const studio = await openStudio()
    await openPage(studio, "/domains", "ada")
    await addDomain("book.example.com")
    await pickFrom("More for book.example.com", "Copy address")
    await screen.findByText("Address copied")
    expect(await navigator.clipboard.readText()).toBe("http://book.example.com.booking.localhost")

    await press("Copy the CNAME value")
    await screen.findByText("CNAME value copied")
    expect(await navigator.clipboard.readText()).toBe("customers.betterbooking.example")
  })

  it("only show themselves to someone who doesn’t run the organization", async () => {
    const studio = await openStudio()
    await studio.app.api.domains.add({ kind: "subdomain", label: "hollis" }, studio.as("ada"))
    await openPage(studio, "/domains", "omar")
    expect(await screen.findByRole("heading", { level: 2, name: "hollis.booking.localhost" })).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Add domain" })).toBeNull()
    await press("More for hollis.booking.localhost")
    await screen.findByRole("menuitem", { name: "Copy address" })
    expect(screen.queryByRole("menuitem", { name: "Remove" })).toBeNull()
  })
})
