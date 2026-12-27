// An invoice's own page: what it shows, taking it from sent to paid and back, and its timeline.
import { fireEvent, screen, waitFor, within } from "@testing-library/react"
import { eq } from "drizzle-orm"
import { describe, expect, it, onTestFinished, vi } from "vite-plus/test"
import { click, dialog, itemsIn, openPage, part, pick, press } from "../test/page"
import { approve, visitorOf } from "../test/steps"
import { as, call } from "../test/visitor"
import { app, db } from "../test/workspace"
import { invoice } from "./db/schema"
import { setInvoiceStatus } from "./invoices.functions"

/** What a description list says for each of its terms. */
const factsIn = (element: Element) =>
  Object.fromEntries(
    [...element.querySelectorAll("dl > div")].map((fact) => [
      fact.querySelector("dt")?.textContent,
      fact.querySelector("dd")?.textContent
    ])
  )

const summary = () => screen.getByRole("region", { name: "Summary" })
const sheet = (number: string) => screen.getByRole("article", { name: `Invoice ${number}` })
const timeline = () => itemsIn(within(screen.getByRole("region", { name: "Timeline" })).getAllByRole("list")[0]!)

describe("the invoice as the customer gets it", () => {
  it("shows who it bills, for what, and what that comes to with tax", async () => {
    await openPage("/invoices/inv-1009", "alan")

    const page = within(sheet("INV-1009"))
    expect(page.getByText("accounts@harborlight.example")).toBeDefined()
    expect(itemsIn(page.getByRole("list", { name: "What it’s for" }))).toEqual([
      "Campaign posters6 × $85.00$510.00",
      "Social media templates1 × $220.00$220.00"
    ])
    expect(factsIn(sheet("INV-1009"))).toEqual({
      Issued: "Oct 20, 2026",
      Due: "Nov 19, 2026",
      Subtotal: "$730.00",
      "Tax (5.5%)": "$40.15",
      Total: "$770.15"
    })
    expect(document.title).toBe("INV-1009 – Better Invoices")
  })

  it("leaves tax out when there's none, and says that nothing is due once it's paid", async () => {
    await openPage("/invoices/inv-1010", "alan")

    expect(factsIn(sheet("INV-1010"))).toEqual({
      Issued: "Sep 2, 2026",
      Due: "Oct 2, 2026",
      Paid: "Oct 1, 2026",
      Total: "$625.00",
      "Amount due": "$0.00"
    })
  })

  it("leaves out notes when there are none", async () => {
    await db.update(invoice).set({ notes: "" }).where(eq(invoice.id, "inv-1010"))
    await openPage("/invoices/inv-1010", "alan")

    expect(within(sheet("INV-1010")).queryByText("Notes")).toBeNull()
  })

  it("prints", async () => {
    const print = vi.fn<() => void>()
    vi.stubGlobal("print", print)
    await openPage("/invoices/inv-1010", "alan")
    await press("Print")

    expect(print).toHaveBeenCalledTimes(1)
  })

  it("says when there's no such invoice, and leads back to the list", async () => {
    await openPage("/invoices/inv-9999", "alan")

    expect(screen.getByRole("heading", { level: 1, name: "Invoice not found" })).toBeDefined()
    await click(screen.getByRole("link", { name: "All invoices", hidden: false }))
    expect(await screen.findByRole("heading", { level: 1, name: "Invoices" })).toBeDefined()
  })
})

describe("payments", () => {
  it("records a payment once it's confirmed, and says so", async () => {
    await openPage("/invoices/inv-1009", "grace")
    await press("Record payment")
    const confirmation = await dialog("Record payment for INV-1009?")
    expect(confirmation.getByText("Harbor Light Bakery paid $770.15 in full today.")).toBeDefined()
    await click(confirmation.getByRole("button", { name: "Record payment" }))

    expect(await screen.findByText("INV-1009 marked as paid")).toBeDefined()
    await waitFor(() => expect(factsIn(summary())).toEqual({ Sent: "Oct 20, 2026", Paid: "Nov 6, 2026" }))
    expect(screen.queryByRole("button", { name: "Record payment" })).toBeNull()
    expect(timeline().at(-1)).toBe("You recorded the paymentNov 6")
    // The button that had it is gone.
    await waitFor(() => expect(document.activeElement?.textContent).toBe("INV-1009"))
  })

  it("keeps the focus on the invoice when it's recorded before the question has faded out", async () => {
    // A browser says when a fade is over, and happy-dom has none.
    const { promise: finished, resolve: finish } = Promise.withResolvers<void>()
    Object.assign(Element.prototype, {
      getAnimations(this: Element) {
        return this.getAttribute("role") === "dialog" ? [{ finished }] : []
      }
    })
    onTestFinished(() => void Reflect.deleteProperty(Element.prototype, "getAnimations"))
    await openPage("/invoices/inv-1009", "grace")
    // Safari doesn't give the focus to a button that's clicked, so the question has no button to give it back to.
    fireEvent.click(screen.getByRole("button", { name: "Record payment" }))
    const question = await dialog("Record payment for INV-1009?")
    await click(question.getByRole("button", { name: "Record payment" }))
    const title = screen.getByRole("heading", { level: 1, name: "INV-1009", hidden: true })
    await waitFor(() => expect(document.activeElement).toBe(title))
    finish()

    await waitFor(() => expect(screen.queryByText("Harbor Light Bakery paid $770.15 in full today.")).toBeNull())
    expect(document.activeElement).toBe(title)
  })

  it("takes no other change while a payment is being saved", async () => {
    await openPage("/invoices/inv-1009", "grace")
    const { promise: saving, resolve: finish } = Promise.withResolvers<void>()
    const save = db.batch.bind(db)
    const saves = vi.spyOn(db, "batch").mockImplementation(async (queries) => {
      await saving
      return save(queries)
    })
    // A save that's never let go would hold up every test after this one.
    onTestFinished(() => {
      saves.mockRestore()
      finish()
    })
    await press("Record payment")
    await click((await dialog("Record payment for INV-1009?")).getByRole("button", { name: "Record payment" }))
    await waitFor(() => expect(saves).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())

    const record = screen.getByRole("button", { name: "Record payment" })
    expect(record.getAttribute("aria-disabled")).toBe("true")
    await click(record)
    expect(screen.queryByRole("dialog")).toBeNull()
    await press("More actions")
    for (const item of await screen.findAllByRole("menuitem")) {
      expect(item.getAttribute("aria-disabled")).toBe("true")
      await click(item)
    }
    finish()

    expect(await screen.findByText("INV-1009 marked as paid")).toBeDefined()
    expect(saves).toHaveBeenCalledTimes(1)
    expect(screen.queryByText("The invoice couldn’t be changed")).toBeNull()
  })

  it("records nothing when it's cancelled", async () => {
    await openPage("/invoices/inv-1009", "grace")
    await press("Record payment")
    await click((await dialog("Record payment for INV-1009?")).getByRole("button", { name: "Cancel" }))

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    const [found] = await db.select().from(invoice).where(eq(invoice.id, "inv-1009"))
    expect(found?.status).toBe("sent")
  })

  it("undoes a payment, so the amount is due again", async () => {
    await openPage("/invoices/inv-1010", "grace")
    expect(summary().textContent).toContain("Paid$625.00")
    await pick("More actions", "Undo payment")

    expect(await screen.findByText("Payment for INV-1010 removed")).toBeDefined()
    await waitFor(() => expect(factsIn(summary())).toEqual({ Sent: "Sep 2, 2026", Due: "Oct 2, 2026" }))
    expect(summary().textContent).toContain("Amount due$625.00")
  })

  it("marks a sent invoice as overdue", async () => {
    await openPage("/invoices/inv-1009", "alan")
    await pick("More actions", "Mark as overdue")

    expect(await screen.findByText("INV-1009 marked as overdue")).toBeDefined()
    expect(screen.getByRole("button", { name: "Record payment" })).toBeDefined()
    await waitFor(() => expect(timeline()).toContain("You marked it as overdueNov 6"))
  })

  it("says how many days a late invoice is late", async () => {
    await openPage("/invoices/inv-1003", "alan")

    expect(screen.getByText("5 days overdue")).toBeDefined()
  })

  it("moves an invoice back to drafts, where it needs its approval to be sent again", async () => {
    await openPage("/invoices/inv-1009", "alan")
    await pick("More actions", "Move back to drafts")

    expect(await screen.findByText("INV-1009 moved back to drafts")).toBeDefined()
    expect(await screen.findByRole("heading", { name: "Needs approval" })).toBeDefined()
    expect(screen.queryByRole("button", { name: "More actions" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Mark as sent" })).toBeNull()
  })

  it("says what went wrong when a change is refused, and that it's gone once one goes through", async () => {
    await openPage("/invoices/inv-1009", "grace")
    // Alan's change is saved just before hers.
    const save = db.batch.bind(db)
    vi.spyOn(db, "batch").mockImplementationOnce(async (queries) => {
      await as("alan", async () => setInvoiceStatus({ data: { id: "inv-1009", status: "overdue" } }))
      return save(queries)
    })
    await pick("More actions", "Mark as overdue")

    const alert = (await screen.findByText("The invoice couldn’t be changed")).closest('[role="alert"]')
    expect(alert?.textContent).toContain("Someone else just changed this invoice. Reload the page and try again.")

    await pick("More actions", "Move back to drafts")
    expect(await screen.findByText("INV-1009 moved back to drafts")).toBeDefined()
    expect(screen.queryByText("The invoice couldn’t be changed")).toBeNull()
  })
})

describe("the timeline", () => {
  it("tells what happened from first to last, with what's still to come", async () => {
    await openPage("/invoices/inv-1009", "grace")

    expect(timeline().map((stop) => stop.replace(/Reply.*|Resolve.*/, ""))).toEqual([
      "Alan Turing created the invoiceOct 20",
      "Alan Turing marked it as sentOct 20",
      expect.stringContaining("Ada Lovelace commentedOct 21Six posters? The brief said eight."),
      "Payment dueNov 19"
    ])
  })

  it("says when payment was due, once that day is over", async () => {
    await openPage("/invoices/inv-1003", "grace")

    expect(timeline()).toEqual([
      "Alan Turing created the invoiceOct 2",
      "Alan Turing marked it as sentOct 2",
      "Payment was dueNov 1"
    ])
  })

  it("puts what happened on the day it was due before that day's end", async () => {
    await db.update(invoice).set({ dueOn: "2026-11-05" }).where(eq(invoice.id, "inv-1003"))
    vi.setSystemTime("2026-11-05T15:00:00Z")
    await call("alan", "POST /comments/threads", {
      subjectType: "invoice",
      subjectId: "inv-1003",
      comment: { body: "They pay tomorrow" }
    })
    vi.setSystemTime("2026-11-06T12:00:00Z")
    await openPage("/invoices/inv-1003", "grace")

    expect(await screen.findByText("They pay tomorrow")).toBeDefined()
    expect(timeline().slice(2)).toEqual([
      expect.stringContaining("Alan Turing commentedNov 5They pay tomorrow"),
      "Payment was dueNov 5"
    ])
  })

  it("tells a visitor when it was sent and paid, and nobody's name", async () => {
    await openPage("/invoices/inv-1001", await visitorOf("inv-1001", "view"))

    expect(timeline()).toEqual(["SentAug 4", "PaidAug 29"])
    expect(screen.queryByText("Alan Turing")).toBeNull()
  })

  it("ends with who approves a draft next, and who after them", async () => {
    await openPage("/invoices/inv-1013", "alan")
    expect(timeline()).toEqual([
      "You created the invoiceNov 5",
      "GHGrace HopperAccounts check",
      "ALAda LovelaceOwner approval"
    ])

    await press("Ask for approval")
    expect(await screen.findByText("Asked for approval")).toBeDefined()
    await waitFor(() =>
      expect(timeline().slice(1)).toEqual([
        "You asked for approvalNov 6",
        "GHWaiting for Grace HopperAccounts check",
        "ALAda LovelaceOwner approval"
      ])
    )
  })

  it("leaves out a step that a request would skip", async () => {
    await openPage("/invoices/inv-1013", "grace")

    // Ada checks what the accountant asks for, and doesn't approve it a second time.
    expect(timeline()).toEqual(["Alan Turing created the invoiceNov 5", "ALAda LovelaceAccounts check"])
  })

  it("has nobody left to approve it once everyone has", async () => {
    await approve("inv-1013")
    await openPage("/invoices/inv-1013", "ada")

    expect(timeline().slice(1)).toEqual([
      "Alan Turing asked for approvalNov 6",
      "Grace Hopper approved itNov 6",
      "You approved itNov 6"
    ])
    expect(factsIn(summary())).toEqual({ "Approved by": "Grace Hopper and Ada Lovelace", Due: "Dec 5, 2026" })
  })
})

describe("a visitor with a link", () => {
  it("sees the invoice without anything to change it, and no sidebar", async () => {
    await openPage("/invoices/inv-1009", await visitorOf("inv-1009", "view"))

    expect(sheet("INV-1009")).toBeDefined()
    expect(
      screen.getAllByRole("button").map((button) => button.getAttribute("aria-label") ?? button.textContent)
    ).toEqual(["Sign in", "Print"])
    expect(screen.queryByRole("region", { name: "Files" })).toBeNull()
    expect(screen.queryByText("All invoices")).toBeNull()
    expect((await part("Summary")).getByText("$770.15")).toBeDefined()
  })

  it("can sign in from there, and comes back to the invoice", async () => {
    await openPage("/invoices/inv-1009", await visitorOf("inv-1009", "view"))
    await press("Sign in")
    await press(/Grace Hopper/)

    expect(await screen.findByRole("button", { name: "Account: Grace Hopper Accountant" })).toBeDefined()
    expect(screen.getByRole("heading", { level: 1, name: "INV-1009" })).toBeDefined()
  })
})

it("still shows the invoice when its comments and approval can't load, and gets them once they can", async () => {
  const features = vi.spyOn(app, "handler").mockImplementation(async () => new Response("", { status: 503 }))
  await openPage("/invoices/inv-1014", "ada")

  expect(sheet("INV-1014")).toBeDefined()
  const approval = await part("Approval")
  expect(await approval.findByText(/^The approval couldn’t load\./)).toBeDefined()
  const [files, comments] = [await part("Files"), await part("Timeline")]
  expect(await files.findByText(/^Files couldn’t load\./)).toBeDefined()
  expect(await comments.findByText("Comments couldn’t load")).toBeDefined()

  features.mockRestore()
  await click(approval.getByRole("button", { name: "Try again" }))
  expect(await screen.findByRole("heading", { name: "Alan Turing needs your approval" })).toBeDefined()
  await click(files.getByRole("button", { name: "Try again" }))
  await waitFor(() => expect(files.queryByText(/^Files couldn’t load\./)).toBeNull())
  await click(comments.getByRole("button", { name: "Try again" }))
  expect(await screen.findByText("Billed from the signed quote:")).toBeDefined()
})
