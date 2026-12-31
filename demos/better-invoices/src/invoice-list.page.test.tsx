// The list of invoices, as the people in the organization open it.
import { screen, waitFor, within } from "@testing-library/react"
import { eq } from "drizzle-orm"
import { describe, expect, it, vi } from "vite-plus/test"
import { hold } from "../test/network"
import { click, keys, openPage, part, pick, press, type } from "../test/page"
import { answerApproval, approve } from "../test/steps"
import { app, db } from "../test/workspace"
import { invoice } from "./db/schema"

/** The groups on the page, each with its invoices' numbers from top to bottom. */
const groups = () =>
  Object.fromEntries(
    screen.getAllByRole("heading", { level: 2 }).flatMap((heading) => {
      const list = heading.closest("section")?.querySelector("ul")
      return list
        ? [[heading.textContent, [...list.textContent.matchAll(/INV-(\d{4})/g)].map(([, number]) => number)]]
        : []
    })
  )

/** An invoice's row, by its number. */
const row = async (number: string) => within((await screen.findByText(`INV-${number}`)).closest("li")!)

describe("what the list shows", () => {
  it("groups open invoices by what they need, with what waits for the reader first", async () => {
    await openPage("/invoices", "ada")

    expect(groups()).toEqual({
      "Waiting for you": ["1014"],
      Overdue: ["1002", "1008", "1003"],
      Sent: ["1004", "1009", "1011", "1012"],
      Drafts: ["1005", "1013"]
    })
    expect(document.title).toBe("Invoices – Better Invoices")
  })

  it("puts back what waits on someone else among the drafts", async () => {
    await openPage("/invoices", "grace")

    expect(groups()).toMatchObject({ Drafts: ["1005", "1013", "1014"] })
    expect(groups()).not.toHaveProperty("Waiting for you")
  })

  it("totals each group, and each currency in it", async () => {
    await openPage("/invoices", "ada")

    // $4,438.25, $5,114.60 and $874.25.
    expect((await part("Overdue")).getByText("$10,427.10")).toBeDefined()
    expect((await part("Sent")).getByText("€13,625.50 and $6,278.34")).toBeDefined()
    // A group of one leaves its total to the invoice.
    expect((await part("Waiting for you")).getAllByText("$1,583.60")).toHaveLength(1)
  })

  it("adds up what customers owe in each currency, and how much of it is late", async () => {
    await openPage("/invoices", "ada")
    const owed = await part("Owed to you")

    expect(owed.getByText("$16,705.44").closest("div")?.textContent).toBe("$16,705.44$10,427.10 overdue")
    expect(owed.getByText("€13,625.50").closest("div")?.textContent).toBe("€13,625.50Nothing overdue")
  })

  it("says when each one is due, or how late it is", async () => {
    const due = async (number: string, dueOn: string) =>
      db
        .update(invoice)
        .set({ dueOn })
        .where(eq(invoice.id, `inv-${number}`))
    await due("1009", "2026-11-06")
    await due("1011", "2026-11-07")
    await due("1003", "2026-11-05")
    await openPage("/invoices", "ada")

    expect((await row("1009")).getByText("Due today")).toBeDefined()
    expect((await row("1011")).getByText("Due tomorrow")).toBeDefined()
    expect((await row("1012")).getByText("Due in 26 days")).toBeDefined()
    expect((await row("1003")).getByText("1 day overdue")).toBeDefined()
    expect((await row("1002")).getByText("47 days overdue")).toBeDefined()
  })

  it("says how each draft's approval stands", async () => {
    await openPage("/invoices", "grace")

    expect((await row("1005")).getByText("Changes requested")).toBeDefined()
    expect((await row("1013")).getByText("Needs approval")).toBeDefined()
    expect((await row("1014")).getByText("In review")).toBeDefined()
  })

  it("says so once a draft is approved or rejected", async () => {
    await approve("inv-1013")
    await answerApproval("ada", "inv-1014", "reject", "We lost the bid")
    await openPage("/invoices", "grace")

    expect((await row("1013")).getByText("Approved")).toBeDefined()
    expect((await row("1014")).getByText("Rejected")).toBeDefined()
  })

  it("says who asked, and for what", async () => {
    await openPage("/invoices", "ada")
    const forApproval = await row("1014")
    expect(forApproval.getByText("Needs your approval")).toBeDefined()
    expect(forApproval.getByText("Asked by Alan Turing")).toBeDefined()

    await openPage("/invoices", "alan")
    const forChanges = await row("1005")
    expect(forChanges.getByText("Needs your changes")).toBeDefined()
    expect(forChanges.getByText("Asked by Grace Hopper")).toBeDefined()
  })

  it("counts the open comment threads on each invoice, and leaves out resolved ones", async () => {
    await openPage("/invoices", "ada")

    expect((await row("1002")).getByText("open comment threads").parentElement?.textContent).toBe(
      "2open comment threads"
    )
    expect((await row("1009")).getByText("open comment thread").parentElement?.textContent).toBe("1open comment thread")
    // INV-1004's only thread is resolved.
    expect((await row("1004")).queryByText(/open comment/)).toBeNull()
  })

  it("opens an invoice from its row", async () => {
    await openPage("/invoices", "ada")
    await click(screen.getByRole("link", { name: "Orbit Freight" }))

    expect(await screen.findByRole("heading", { level: 1, name: "INV-1004" })).toBeDefined()
    await click(screen.getByRole("link", { name: "All invoices" }))
    expect(await screen.findByRole("heading", { level: 1, name: "Invoices" })).toBeDefined()
  })
})

describe("finding invoices", () => {
  it("shows paid ones by the month they were paid, the latest first", async () => {
    await openPage("/invoices", "ada")
    await click(screen.getByRole("link", { name: "Paid 5" }))

    await screen.findByRole("heading", { name: "October 2026" })
    expect(groups()).toEqual({
      "October 2026": ["1007", "1010"],
      "September 2026": ["1006", "1015"],
      "August 2026": ["1001"]
    })
    expect(Object.keys(groups())).toEqual(["October 2026", "September 2026", "August 2026"])
    expect((await row("1007")).getByText("Paid Oct 6, 2026")).toBeDefined()
    expect(window.location.search).toBe("?view=paid")
    expect(screen.getByRole("link", { name: "Paid 5" }).getAttribute("aria-current")).toBe("page")
    expect(screen.getByRole("link", { name: "Open 10" }).getAttribute("aria-current")).toBeNull()
  })

  it.each([
    ["a customer", "STREET CLINIC", { Overdue: ["1003"] }],
    ["an email", " orders@tidewater ", { Drafts: ["1005"] }],
    ["a number", "inv-101", { Sent: ["1011", "1012"], Drafts: ["1013", "1014"] }]
  ])("finds invoices by %s, in any case", async (_, query, found) => {
    await openPage("/invoices", "grace")
    await type("Search invoices", query)

    await waitFor(() => expect(groups()).toEqual(found))
    expect(new URLSearchParams(window.location.search).get("q")).toBe(query)
  })

  it("keeps the caret where someone types in the middle of a search", async () => {
    await openPage("/invoices?q=hbor", "ada")
    const field = await screen.findByLabelText<HTMLInputElement>("Search invoices")
    await click(field)
    await keys("{Home}{ArrowRight}ar")

    expect(field.value).toBe("harbor")
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("q")).toBe("harbor"))
    expect(field.value).toBe("harbor")
    expect(field.selectionStart).toBe(3)
  })

  it("counts what matches in each tab, and what shows for a screen reader", async () => {
    await openPage("/invoices?q=harbor", "ada")

    expect(screen.getByRole("link", { name: "Open 1" })).toBeDefined()
    expect(screen.getByRole("link", { name: "Paid 1" })).toBeDefined()
    expect(screen.getByText("1 invoice shown")).toBeDefined()
    // What customers owe is about all of them, whatever the search.
    expect((await part("Owed to you")).getByText("$16,705.44")).toBeDefined()

    await click(screen.getByRole("link", { name: "Paid 1" }))
    await waitFor(() => expect(window.location.search).toBe("?q=harbor&view=paid"))
    expect(screen.getByRole("link", { name: "Open 1" })).toBeDefined()
  })

  it("leads to the other tab when only that has a match", async () => {
    await openPage("/invoices?q=INV-1007", "ada")
    expect(screen.getByText("No open invoices match")).toBeDefined()
    await press("Show 1 paid invoice")

    await waitFor(() => expect(groups()).toEqual({ "October 2026": ["1007"] }))
    expect(window.location.search).toBe("?q=INV-1007&view=paid")
  })

  it("offers to clear a search that finds nothing at all", async () => {
    await openPage("/invoices?q=nobody&view=paid", "ada")
    expect(screen.getByText("No paid invoices match")).toBeDefined()
    await press("Clear search")

    expect(await screen.findByText("5 invoices shown")).toBeDefined()
    expect(window.location.search).toBe("?view=paid")
  })

  it("sorts each group by amount or customer, and by date again", async () => {
    await openPage("/invoices", "ada")

    await pick("Sort by: Date", "Amount, largest first", "menuitemradio")
    await waitFor(() => expect(groups()).toMatchObject({ Overdue: ["1008", "1002", "1003"] }))
    expect(window.location.search).toBe("?order=amount")

    await pick("Sort by: Amount", "Customer, A to Z", "menuitemradio")
    await waitFor(() =>
      expect(groups()).toMatchObject({ Overdue: ["1002", "1003", "1008"], Sent: ["1009", "1012", "1011", "1004"] })
    )

    await pick("Sort by: Customer", "Date", "menuitemradio")
    await waitFor(() => expect(groups()).toMatchObject({ Overdue: ["1002", "1008", "1003"] }))
    expect(window.location.search).toBe("")
  })

  it("opens as it's shared, with its search and order", async () => {
    await openPage("/invoices?q=INV-100&order=amount", "ada")

    expect(groups()).toEqual({ Overdue: ["1008", "1002", "1003"], Sent: ["1004", "1009"], Drafts: ["1005"] })
    expect(screen.getByRole<HTMLInputElement>("searchbox", { name: "Search invoices" }).value).toBe("INV-100")
    expect(screen.getByRole("button", { name: "Sort by: Amount" })).toBeDefined()
  })

  it("takes an address it doesn't know for the plain list", async () => {
    await openPage("/invoices?view=everything&order=random&q=", "ada")

    expect(screen.getByRole("button", { name: "Sort by: Date" })).toBeDefined()
    expect(screen.getByText("10 invoices shown")).toBeDefined()
  })
})

describe("an empty list", () => {
  it("says that every invoice is paid", async () => {
    await db.update(invoice).set({ status: "paid", paidOn: "2026-11-06" })
    await openPage("/invoices", "grace")

    expect(screen.getByText("All caught up")).toBeDefined()
    expect(screen.getByText("Every invoice you’ve sent is paid.")).toBeDefined()
  })

  it("says that nothing is paid yet", async () => {
    await db.update(invoice).set({ status: "sent", paidOn: null })
    await openPage("/invoices?view=paid", "grace")

    expect(screen.getByText("Nothing paid yet")).toBeDefined()
  })
})

it("still lists the invoices when their approvals and comments couldn't load, and gets those itself", async () => {
  const { handler } = app
  const features = vi.spyOn(app, "handler").mockResolvedValue(new Response("", { status: 503 }))
  const asked = hold("GET", /^\/api\/apps\//)
  await openPage("/invoices", "ada")
  expect((await row("1014")).getByText("Draft")).toBeDefined()

  features.mockImplementation(handler)
  asked.letGo()
  await waitFor(async () => expect((await row("1014")).getByText("Needs your approval")).toBeDefined())
  await waitFor(async () => expect((await row("1002")).getByText("open comment threads")).toBeDefined())
})

it("comes with its approvals and comment counts, so the page doesn't ask for them again", async () => {
  const asked = hold("GET", /^\/api\/apps\//)
  await openPage("/invoices", "ada")

  expect((await row("1014")).getByText("Needs your approval")).toBeDefined()
  expect((await row("1005")).getByText("Changes requested")).toBeDefined()
  expect((await row("1002")).getByText("open comment threads")).toBeDefined()
  expect(asked.count).toBe(0)
})
