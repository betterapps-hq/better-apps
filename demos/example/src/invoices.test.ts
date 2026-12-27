import { eq } from "drizzle-orm"
import { describe, expect, it, vi } from "vite-plus/test"
import { joinStudioAs } from "../test/organizations"
import { answerApproval, approvalFor, approve, askForApproval, shareInvoice, visitorOf } from "../test/steps"
import { as, call, Visitor, type Person, type Someone } from "../test/visitor"
import { db } from "../test/workspace"
import { loadInvoiceActivity } from "./activity.functions"
import { invoice, type InvoiceStatus } from "./db/schema"
import { getInvoice, listInvoices, setInvoiceStatus } from "./invoices.functions"

const list = async (who: Someone) => as(who, async () => listInvoices())
const open = async (who: Someone, id: string) => as(who, async () => getInvoice({ data: { id } }))
const move = async (who: Someone, id: string, status: InvoiceStatus) =>
  as(who, async () => setInvoiceStatus({ data: { id, status } }))
const find = async (id: string) => (await db.select().from(invoice).where(eq(invoice.id, id)))[0]!

/** An invoice's timeline, as lines such as "Grace Hopper paid". */
const timelineOf = async (who: Someone, id: string) =>
  (await as(who, async () => loadInvoiceActivity({ data: { invoiceId: id } }))).map(
    ({ type, person }) => `${person?.name ?? "Someone"} ${type}`
  )

describe("the list", () => {
  it("has every invoice, the newest first, with the days until each is due", async () => {
    const invoices = (await list("alan"))!

    expect(invoices.map(({ number }) => number).slice(0, 4)).toEqual(["INV-1014", "INV-1013", "INV-1012", "INV-1011"])
    expect(invoices).toHaveLength(15)
    const daysOf = (number: string) => invoices.find((found) => found.number === number)?.daysToDue
    expect(daysOf("INV-1009")).toBe(13)
    expect(daysOf("INV-1003")).toBe(-5)
  })

  it("counts days from midnight to midnight, however late in the day it is", async () => {
    await db.update(invoice).set({ dueOn: "2026-11-07" }).where(eq(invoice.id, "inv-1009"))
    vi.setSystemTime("2026-11-07T23:59:00Z")
    expect((await open("ada", "inv-1009"))?.daysLate).toBe(0)

    vi.setSystemTime("2026-11-08T00:01:00Z")
    expect((await open("ada", "inv-1009"))?.daysLate).toBe(1)
  })

  it("has nothing for someone who isn't signed in, or who only has a link", async () => {
    expect(await list(null)).toBeNull()
    expect(await list(await visitorOf("inv-1009", "comment"))).toBeNull()
  })
})

describe("one invoice", () => {
  it("has what it bills for, in order, and what that comes to", async () => {
    const found = (await open("alan", "inv-1004"))!

    expect(found.lines.map(({ description, quantity, unitAmount }) => [description, quantity, unitAmount])).toEqual([
      ["Route planning dashboard", 1, 720_000],
      ["Data pipeline integration", 40, 9500],
      ["Onboarding sessions", 3, 15_000]
    ])
    // 11,450.00 and 19% VAT.
    expect([found.amount, found.currency]).toEqual([1_362_550, "EUR"])
  })

  it("isn't found when there's no such invoice", async () => {
    await expect(open("ada", "inv-9999")).rejects.toMatchObject({ isNotFound: true })
  })

  it("opens for someone with a link for anyone, and no other invoice does", async () => {
    const visitor = await visitorOf("inv-1009", "view")

    expect((await open(visitor, "inv-1009"))?.number).toBe("INV-1009")
    expect(await open(visitor, "inv-1012")).toBeNull()
  })

  it("asks for sign-in when a link is only for the organization, and when there's no such invoice", async () => {
    expect(await open(await visitorOf("inv-1009", "organization"), "inv-1009")).toBeNull()
    expect(await open(null, "inv-1009")).toBeNull()
    // The same as for one that exists, so nobody learns which ones do.
    expect(await open(null, "inv-9999")).toBeNull()
  })

  it("closes again for a visitor once their link is turned off", async () => {
    const { id, address } = await shareInvoice("inv-1009", "view")
    const visitor = new Visitor()
    await visitor.send(address)
    expect(await open(visitor, "inv-1009")).not.toBeNull()

    await call("ada", `PATCH /short-links/${id}`, { enabled: false })

    expect(await open(visitor, "inv-1009")).toBeNull()
  })
})

describe("payments", () => {
  it("records a payment on the day it's made, and clears it when it's undone", async () => {
    await move("grace", "inv-1009", "paid")
    expect(await find("inv-1009")).toMatchObject({ status: "paid", paidOn: "2026-11-06" })

    await move("grace", "inv-1009", "sent")
    expect(await find("inv-1009")).toMatchObject({ status: "sent", paidOn: null })
  })

  it("keeps the first day when it's paid already, and says nothing twice", async () => {
    await move("alan", "inv-1001", "paid")

    expect((await find("inv-1001")).paidOn).toBe("2026-08-29")
    expect(await timelineOf("ada", "inv-1001")).toEqual([
      "Alan Turing created",
      "Alan Turing sent",
      "Grace Hopper paid"
    ])
  })

  it("refuses anyone who isn't signed in, even with a link that lets them comment", async () => {
    for (const who of [null, await visitorOf("inv-1009", "comment")]) {
      await expect(move(who, "inv-1009", "paid")).rejects.toThrow("Sign in to change invoices.")
    }
    expect((await find("inv-1009")).status).toBe("sent")
  })

  it("isn't found when there's no such invoice", async () => {
    await expect(move("ada", "inv-9999", "paid")).rejects.toMatchObject({ isNotFound: true })
  })

  it("saves nothing when someone else changed the invoice first, and says so", async () => {
    // Alan's change is saved after Grace's was checked, and before it's saved.
    const save = db.batch.bind(db)
    vi.spyOn(db, "batch").mockImplementationOnce(async (queries) => {
      await move("alan", "inv-1009", "overdue")
      return save(queries)
    })

    await expect(move("grace", "inv-1009", "paid")).rejects.toThrow(
      "Someone else just changed this invoice. Reload the page and try again."
    )

    expect((await find("inv-1009")).status).toBe("overdue")
    // The payment isn't on the timeline either.
    expect(await timelineOf("ada", "inv-1009")).toEqual([
      "Alan Turing created",
      "Alan Turing sent",
      "Alan Turing markedOverdue"
    ])
  })
})

describe("the timeline", () => {
  it("says who moved an invoice, and what that meant", async () => {
    const steps: [Person, InvoiceStatus][] = [
      ["ada", "overdue"],
      ["grace", "paid"],
      ["alan", "sent"],
      ["alan", "draft"]
    ]
    for (const [minute, [who, status]] of steps.entries()) {
      vi.setSystemTime(Date.UTC(2026, 10, 6, 13, minute))
      await move(who, "inv-1009", status)
    }

    expect(await timelineOf("grace", "inv-1009")).toEqual([
      "Alan Turing created",
      "Alan Turing sent",
      "Ada Lovelace markedOverdue",
      "Grace Hopper paid",
      "Alan Turing paymentRemoved",
      "Alan Turing movedToDrafts"
    ])
  })

  it("has each request for approval, its answers, and who withdrew it", async () => {
    const at = (minute: number) => vi.setSystemTime(Date.UTC(2026, 10, 6, 13, minute))
    at(1)
    await askForApproval("alan", "inv-1013")
    at(2)
    await answerApproval("grace", "inv-1013", "changes", "Wrong rate")
    at(3)
    await answerApproval("alan", "inv-1013", "approve")
    at(4)
    await answerApproval("grace", "inv-1013", "approve")
    at(5)
    const { run } = await approvalFor("ada", "inv-1013")
    await call("ada", `PUT /workflows/runs/${run.id}/cancellation`)
    at(6)
    await askForApproval("grace", "inv-1013")
    at(7)
    await answerApproval("ada", "inv-1013", "reject", "Not now")

    expect(await timelineOf("alan", "inv-1013")).toEqual([
      "Alan Turing created",
      "Alan Turing asked",
      "Grace Hopper changesRequested",
      "Alan Turing asked",
      "Grace Hopper approved",
      "Ada Lovelace withdrawn",
      "Grace Hopper asked",
      "Ada Lovelace rejected"
    ])
  })

  it("tells a visitor only that it was sent and paid, and never who did it", async () => {
    await approve("inv-1013")
    await move("alan", "inv-1013", "sent")
    await move("grace", "inv-1013", "paid")
    const visitor = await visitorOf("inv-1013", "view")

    const activity = await as(visitor, async () => loadInvoiceActivity({ data: { invoiceId: "inv-1013" } }))

    expect(activity.map(({ type, person }) => [type, person])).toEqual([
      ["sent", null],
      ["paid", null]
    ])
  })

  it("tells a visitor nothing that no longer holds", async () => {
    const paid = await visitorOf("inv-1001", "view")
    expect(await timelineOf(paid, "inv-1001")).toEqual(["Someone sent", "Someone paid"])

    await move("grace", "inv-1001", "sent")
    expect(await timelineOf(paid, "inv-1001")).toEqual(["Someone sent"])

    await move("grace", "inv-1001", "draft")
    expect(await timelineOf(paid, "inv-1001")).toEqual([])
  })

  it("tells someone without a link nothing", async () => {
    expect(await timelineOf(null, "inv-1009")).toEqual([])
  })

  it("names someone new in the organization", async () => {
    await move(await joinStudioAs("Mary"), "inv-1009", "paid")

    expect((await timelineOf("ada", "inv-1009")).at(-1)).toBe("Mary paid")
  })
})
