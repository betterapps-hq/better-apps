// Switching between organizations, making one, and what one looks like before it has any invoices.
import { act, screen, waitFor, within } from "@testing-library/react"
import { eq } from "drizzle-orm"
import { describe, expect, it, vi } from "vite-plus/test"
import { hold, lose, replace } from "../test/network"
import { addTo, bookkeeping, ownerOf, signInTo, studio, switchTo } from "../test/organizations"
import { click, dialog, keys, labeled, openPage, pick, press, type } from "../test/page"
import { shareInvoice } from "../test/steps"
import { currentVisitor, joinAs, settle } from "../test/visitor"
import { db } from "../test/workspace"
import { member } from "./db/auth-schema"

const switcher = async (name: string) => screen.findByRole("button", { name: `Organization: ${name} Better Invoices` })

describe("the switcher", () => {
  it("opens the invoices of another organization, with what its owner can do", async () => {
    await openPage("/notes", "grace")
    await click(await switcher("Better Apps Studio"))
    const menu = within(await screen.findByRole("menu"))
    expect(
      menu.getAllByRole("menuitemradio").map((item) => [item.textContent, item.getAttribute("aria-checked")])
    ).toEqual([
      ["Better Apps Studio", "true"],
      ["Hopper Bookkeeping", "false"]
    ])
    await click(menu.getByRole("menuitemradio", { name: "Hopper Bookkeeping" }))

    expect(await switcher("Hopper Bookkeeping")).toBeDefined()
    expect(window.location.pathname).toBe("/invoices")
    expect(await screen.findByText("Copperline Plumbing")).toBeDefined()
    expect(screen.queryByText("Bluebird Coffee Roasters")).toBeNull()
    expect(screen.getByRole("button", { name: "Account: Grace Hopper Owner" })).toBeDefined()
  })

  it("does nothing when they pick the one that's open", async () => {
    await openPage("/notes", "grace")
    await pick(/^Organization/, "Better Apps Studio", "menuitemradio")

    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull())
    expect(window.location.pathname).toBe("/notes")
  })

  it("says when switching didn't work, and stays", async () => {
    await openPage("/invoices", "grace")
    lose("POST", /\/organization\/set-active$/)
    await pick(/^Organization/, "Hopper Bookkeeping", "menuitemradio")

    expect(await screen.findByText("Switching organizations failed")).toBeDefined()
    expect(screen.getByText("Check your connection and try again.")).toBeDefined()
    expect(await switcher("Better Apps Studio")).toBeDefined()
  })

  it("works with the keyboard", async () => {
    await openPage("/invoices", "grace")
    act(() => screen.getByRole("button", { name: /^Organization/ }).focus())
    await keys("{Enter}")
    await screen.findByRole("menu")
    await waitFor(() => expect(document.activeElement?.textContent).toBe("Better Apps Studio"))
    await keys("{ArrowDown}{Enter}")

    expect(await switcher("Hopper Bookkeeping")).toBeDefined()
  })
})

describe("another tab", () => {
  it("loads again when someone comes back to it in another organization", async () => {
    await openPage("/invoices", "grace")
    const reload = vi.spyOn(window.location, "reload").mockImplementation(() => undefined)
    act(() => void window.dispatchEvent(new Event("focus")))
    await act(settle)
    expect(reload).not.toHaveBeenCalled()

    await switchTo(bookkeeping, currentVisitor())
    act(() => void window.dispatchEvent(new Event("focus")))
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
    reload.mockRestore()
  })
})

describe("making an organization", () => {
  it("opens the new one, which has nothing in it, with a way to one that does", async () => {
    await openPage("/invoices", "ada")
    await pick(/^Organization/, "New organization")
    const form = await dialog("New organization")
    await type("Name", "  Café Luna ")
    await click(form.getByRole("button", { name: "Create organization" }))

    expect(await switcher("Café Luna")).toBeDefined()
    expect(await screen.findByText("No invoices yet")).toBeDefined()
    expect(screen.getByRole("button", { name: "Account: Ada Lovelace Owner" })).toBeDefined()
    await press("Switch to Better Apps Studio")
    expect(await switcher("Better Apps Studio")).toBeDefined()
    expect(await screen.findByText("Bluebird Coffee Roasters")).toBeDefined()
  })

  it("needs a name, and says why it didn't work", async () => {
    await openPage("/invoices", "ada")
    await pick(/^Organization/, "New organization")
    const form = await dialog("New organization")
    const create = form.getByRole("button", { name: "Create organization" })
    await click(create)
    expect((await form.findByRole("alert")).textContent).toBe("Enter a name.")
    expect(form.getByLabelText(labeled("Name")).getAttribute("aria-invalid")).toBe("true")

    await type("Name", "Café Luna")
    let refusal = () =>
      Response.json({ message: "You have reached the maximum number of organizations" }, { status: 403 })
    replace("POST", /\/organization\/create$/, () => refusal())
    await click(create)
    await waitFor(() =>
      expect(form.getByRole("alert").textContent).toBe("You have reached the maximum number of organizations")
    )
    expect(form.getByLabelText<HTMLInputElement>(labeled("Name")).value).toBe("Café Luna")

    refusal = () => new Response("", { status: 502 })
    await click(create)
    await waitFor(() => expect(form.getByRole("alert").textContent).toBe("That didn’t work. Try again in a moment."))
  })

  it("makes one, however often the button is pressed", async () => {
    await openPage("/invoices", "ada")
    await pick(/^Organization/, "New organization")
    const form = await dialog("New organization")
    await type("Name", "蔵")
    const requests = hold("POST", /\/organization\/create$/)
    await click(form.getByRole("button", { name: "Create organization" }))
    await click(await form.findByRole("button", { name: "Creating" }))
    requests.letGo()

    expect(await switcher("蔵")).toBeDefined()
    expect(requests.count).toBe(1)
  })

  it("can be given up", async () => {
    await openPage("/notes", "ada")
    await pick(/^Organization/, "New organization")
    await click((await dialog("New organization")).getByRole("button", { name: "Cancel" }))

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(window.location.pathname).toBe("/notes")
  })
})

describe("someone without an organization", () => {
  it.each(["/", "/invoices", "/notes", "/settings/domains"])("is asked to make one at %s", async (address) => {
    await openPage(address, await joinAs("Mary"))

    expect(await screen.findByRole("heading", { name: "New organization" })).toBeDefined()
    expect(window.location.pathname).toBe("/organizations/new")
    expect(screen.queryByRole("heading", { name: "Or open one you’re in" })).toBeNull()
  })

  it("makes one, which starts empty", async () => {
    await openPage("/invoices", await joinAs("Mary"))
    await type("Name", "Corner Bakery")
    await press("Create organization")

    expect(await switcher("Corner Bakery")).toBeDefined()
    expect(await screen.findByText("No invoices yet")).toBeDefined()
    expect(screen.queryByRole("button", { name: /^Switch to/ })).toBeNull()
  })

  it("can sign out", async () => {
    await openPage("/invoices", await joinAs("Mary"))
    await press("Sign out")

    expect(await screen.findByRole("heading", { name: "Sign in to Better Invoices" })).toBeDefined()
  })

  it("can open one they're still in, once they've left the one they had open", async () => {
    const kim = await addTo(bookkeeping, await joinAs("Kim"))
    await addTo(studio, kim)
    await db.delete(member).where(eq(member.organizationId, studio))
    await openPage("/invoices", kim)
    expect(await screen.findByRole("heading", { name: "Or open one you’re in" })).toBeDefined()
    await press("Hopper Bookkeeping")

    expect(await switcher("Hopper Bookkeeping")).toBeDefined()
  })
})

it("sends someone who isn't signed in to sign in before they make one", async () => {
  await openPage("/organizations/new", null)

  expect(await screen.findByRole("heading", { name: "Sign in to Better Invoices" })).toBeDefined()
})

describe("an invoice of another organization", () => {
  it("isn't found, and may be in another of theirs", async () => {
    await openPage("/invoices/bookkeeping-1003", "grace")
    expect(await screen.findByRole("heading", { name: "Invoice not found" })).toBeDefined()
    expect(
      screen.getByText(
        "It isn’t in Better Apps Studio. If it’s in another of your organizations, switch to that one first."
      )
    ).toBeDefined()

    await openPage("/invoices/bookkeeping-1003", "ada")
    expect(await screen.findByText("There’s no invoice at this address. It may have been deleted.")).toBeDefined()
  })

  it("is from that organization", async () => {
    await openPage("/invoices/bookkeeping-1003", await signInTo(bookkeeping, "grace"))

    expect(await screen.findByText("Hopper Bookkeeping", { selector: ".sheet-company" })).toBeDefined()
  })

  it.each([
    ["view", "Your link to this invoice lets you read the comments, but not add any."],
    ["comment", null]
  ] as const)("shows someone with a link to %s only what the link lets them see", async (access, refusal) => {
    const sam = await ownerOf("Corner Bakery", "Sam")
    await sam.send((await shareInvoice("inv-1012", access)).address)
    await openPage("/invoices/inv-1012", sam)

    expect(await screen.findByText("Sent along with the design system handoff.")).toBeDefined()
    expect(screen.queryByRole("button", { name: "Share" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Record payment" })).toBeNull()
    expect(screen.queryByRole("region", { name: "Files" })).toBeNull()
    expect(screen.queryByText(/^Sign in to/)).toBeNull()
    expect(refusal === null || screen.getByText(refusal)).toBeTruthy()
    expect(screen.queryByRole("textbox", { name: "Comment on the invoice" }) === null).toBe(refusal !== null)
  })
})
