// Getting a draft approved, from the invoice's page, as each of the people it goes past.
import { act, screen, waitFor, within } from "@testing-library/react"
import { eq, inArray } from "drizzle-orm"
import { describe, expect, it } from "vite-plus/test"
import { hold, lose } from "../test/network"
import { joinStudioAs, signInTo, bookkeeping } from "../test/organizations"
import { click, clickTwice, dialog, labeled, openPage, part, press, type } from "../test/page"
import { answerApproval, approvalFor, askForApproval, waitingOn } from "../test/steps"
import { call, settle } from "../test/visitor"
import { db, ids } from "../test/workspace"
import { member, user } from "./db/auth-schema"

const headline = async (text: string) => screen.findByRole("heading", { level: 2, name: text })

/** The buttons for the approval, in order. */
const choices = async () =>
  (await part("Approval"))
    .queryAllByRole("button")
    .map((button) => button.textContent)
    .filter((name) => !name.startsWith("Go to the comment"))

describe("getting a large invoice approved", () => {
  it("goes from Alan to Grace to Ada, and then Alan sends it", async () => {
    await openPage("/invoices/inv-1013", "alan")
    await headline("Needs approval")
    expect(await choices()).toEqual(["Ask for approval"])
    await press("Ask for approval")
    await headline("Waiting for Grace Hopper")
    expect(await choices()).toEqual(["Withdraw request"])

    await openPage("/invoices/inv-1013", "grace")
    await headline("Alan Turing needs your approval")
    expect(await choices()).toEqual(["Approve", "Ask for changes", "Reject"])
    await press("Approve")
    // She hears who it goes to next, and sees her answer before the page has loaded again.
    expect(await screen.findByText("Approved. Waiting for Ada Lovelace.")).toBeDefined()
    expect((await part("Timeline")).getByText("approved it", { exact: false }).textContent).toBe("You approved it")
    expect(await choices()).toEqual([])

    await openPage("/invoices/inv-1013", "ada")
    await headline("Alan Turing needs your approval")
    await press("Approve")
    expect(await screen.findByText("INV-1013 approved")).toBeDefined()
    // The button that had the focus is gone.
    await waitFor(() => expect(document.activeElement?.textContent).toBe("Approved, ready to send"))

    await openPage("/invoices/inv-1013", "alan")
    await headline("Approved, ready to send")
    expect(await choices()).toEqual(["Mark as sent"])
    await press("Mark as sent")
    expect(await screen.findByText("INV-1013 marked as sent")).toBeDefined()
    expect(await screen.findByRole("button", { name: "Record payment" })).toBeDefined()
  })

  it("says who approves it before anyone asks, for whoever would", async () => {
    await openPage("/invoices/inv-1013", "alan")
    expect((await part("Summary")).getByText("Approvers").parentElement?.textContent).toBe(
      "ApproversGrace Hopper, then Ada Lovelace"
    )

    await openPage("/invoices/inv-1013", "grace")
    expect((await part("Summary")).getByText("Approvers").parentElement?.textContent).toBe("ApproversAda Lovelace")
  })

  it("says who comes after the check once someone has asked, whoever reads it", async () => {
    await askForApproval("alan", "inv-1013")
    await openPage("/invoices/inv-1013", "grace")

    expect((await part("Summary")).getByText("Next").parentElement?.textContent).toBe("NextAda Lovelace")
  })
})

describe("asking for changes", () => {
  it("needs a reason, which goes on the timeline and beside the button to ask again", async () => {
    await openPage("/invoices/inv-1014", "ada")
    await press("Ask for changes")
    const form = await dialog("Ask Alan Turing for changes")
    expect(form.getByText("Your team can read this on the timeline. Customers can’t.")).toBeDefined()

    await click(form.getByRole("button", { name: "Ask for changes" }))
    expect(await form.findByText("Say what needs to change.")).toBeDefined()
    await waitFor(() => expect(document.activeElement).toBe(form.getByLabelText(labeled("What needs to change?"))))
    expect(await waitingOn("inv-1014")).toEqual(["Ada Lovelace"])

    await type("What needs to change?", "Bill the boards at the quoted rate")
    expect(form.queryByText("Say what needs to change.")).toBeNull()
    await click(form.getByRole("button", { name: "Ask for changes" }))
    expect(await screen.findByText("Asked for changes")).toBeDefined()
    await headline("Waiting for Alan Turing to make changes")
    // The button that opened the dialog is gone.
    await waitFor(() => expect(document.activeElement?.textContent).toBe("Waiting for Alan Turing to make changes"))

    await openPage("/invoices/inv-1014", "alan")
    await headline("Ada Lovelace asked you for changes")
    expect(await choices()).toEqual(["Ask for approval again"])
    // It's quoted beside the button, and leads to where people can reply.
    await press("Go to the comment: Bill the boards at the quoted rate")
    await waitFor(() => expect(document.activeElement?.textContent).toContain("Bill the boards at the quoted rate"))
    expect(document.activeElement?.tagName).toBe("ARTICLE")
    expect(document.activeElement?.closest("li")?.textContent).toContain("Ada Lovelace asked for changes")
    expect((await part("Timeline")).getAllByText("Bill the boards at the quoted rate")).toHaveLength(1)

    await press("Ask for approval again")
    expect(await screen.findByText("Asked for approval again")).toBeDefined()
    await headline("Waiting for Grace Hopper")
    expect(await (await part("Timeline")).findByText("asked for approval again", { exact: false })).toBeDefined()
  })

  it("starts the approval over once they're made, so what was approved before doesn't count", async () => {
    await askForApproval("alan", "inv-1013")
    await answerApproval("grace", "inv-1013", "approve")
    await openPage("/invoices/inv-1013", "ada")
    expect((await part("Summary")).getByText("Approved by").parentElement?.textContent).toBe("Approved byGrace Hopper")

    await answerApproval("ada", "inv-1013", "changes", "Bill the installation on its own")
    await answerApproval("alan", "inv-1013", "approve")
    await openPage("/invoices/inv-1013", "ada")
    await headline("Waiting for Grace Hopper")
    expect((await part("Summary")).queryByText("Approved by")).toBeNull()
  })

  it("opens the reason's thread when it was resolved", async () => {
    await openPage("/invoices/inv-1005", "alan")
    const reason = "The quote has 10 product photos, and this bills 12. Which is right?"
    const timeline = await part("Timeline")
    await click(
      within((await timeline.findByText(reason)).closest("article")!).getByRole("button", { name: "Resolve" })
    )
    await waitFor(() => expect(timeline.queryByText(reason)).toBeNull())
    await press(`Go to the comment: ${reason}`)

    expect(await timeline.findByText(reason)).toBeDefined()
    await waitFor(() => expect(document.activeElement).toBe(timeline.getByText(reason).closest("article")))
  })

  it("shows the reason that came with the first start", async () => {
    await openPage("/invoices/inv-1005", "alan")

    await headline("Grace Hopper asked you for changes")
    expect(
      screen.getByRole("button", {
        name: "Go to the comment: The quote has 10 product photos, and this bills 12. Which is right?"
      })
    ).toBeDefined()
  })
})

describe("rejecting", () => {
  it("needs a reason, and leaves it to people whether to ask again", async () => {
    await openPage("/invoices/inv-1014", "ada")
    await press("Reject")
    const form = await dialog("Reject INV-1014")
    await click(form.getByRole("button", { name: "Reject" }))
    expect(await form.findByText("Say why you’re rejecting it.")).toBeDefined()
    await type("Why are you rejecting it?", "We lost the bid")
    await click(form.getByRole("button", { name: "Reject" }))

    expect(await screen.findByText("INV-1014 rejected")).toBeDefined()
    await headline("Rejected by you")
    expect(await choices()).toEqual(["Ask for approval"])
    expect(await screen.findByRole("button", { name: "Go to the comment: We lost the bid" })).toBeDefined()

    await openPage("/invoices/inv-1014", "alan")
    await headline("Rejected by Ada Lovelace")
    expect(await choices()).toEqual(["Ask for approval again"])
    await act(settle)
    expect((await part("Summary")).queryByText("Approvers")).toBeNull()
  })

  it("forgets a reason that was given up", async () => {
    await openPage("/invoices/inv-1014", "ada")
    await press("Reject")
    await type("Why are you rejecting it?", "Too much")
    await click((await dialog("Reject INV-1014")).getByRole("button", { name: "Cancel" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())

    await press("Reject")
    expect((await screen.findByLabelText<HTMLTextAreaElement>(labeled("Why are you rejecting it?"))).value).toBe("")
    expect(await waitingOn("inv-1014")).toEqual(["Ada Lovelace"])
  })

  it("keeps the reason when it can't be sent, and says why", async () => {
    await openPage("/invoices/inv-1014", "ada")
    await press("Reject")
    await type("Why are you rejecting it?", "We lost the bid")
    // Ada approves it in another tab first.
    await answerApproval("ada", "inv-1014", "approve")
    const form = await dialog("Reject INV-1014")
    await click(form.getByRole("button", { name: "Reject" }))

    await waitFor(() => expect(form.getByRole("alert")).toBeDefined())
    expect(form.getByLabelText<HTMLTextAreaElement>(labeled("Why are you rejecting it?")).value).toBe("We lost the bid")
    expect((await approvalFor("ada", "inv-1014")).run.state).toBe("approved")
  })

  it("leaves the focus on what became of it, even when the page hears about that a moment later", async () => {
    await openPage("/invoices/inv-1014", "ada")
    await press("Reject")
    await type("Why are you rejecting it?", "We lost the bid")
    const form = await dialog("Reject INV-1014")
    const button = form.getByRole("button", { name: "Reject" })
    const failing = lose("PUT", /\/responses\/me$/)
    const reading = hold("GET", /\/runs\/latest$/)
    await click(button)
    await form.findByRole("alert")
    failing.mend()

    // What the page reads again after the failure comes in while the second try is being saved. So once that's through,
    // the page doesn't know yet, and still has the button that opened the question.
    const saving = hold("PUT", /\/responses\/me$/)
    await click(button)
    await db.update(user).set({ name: "Alan M. Turing" }).where(eq(user.email, "alan@example.com"))
    reading.letGo()
    const heading = await screen.findByText("Alan M. Turing needs your approval")
    saving.letGo()

    expect(await headline("Rejected by you")).toBe(heading)
    await waitFor(() => expect(document.activeElement).toBe(heading))
  })
})

describe("withdrawing a request", () => {
  it("asks first, and lets Alan ask again", async () => {
    await openPage("/invoices/inv-1014", "alan")
    await press("Withdraw request")
    const confirmation = await dialog("Withdraw the request to approve INV-1014?")
    await click(confirmation.getByRole("button", { name: "Cancel" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    await headline("Waiting for Ada Lovelace")

    await press("Withdraw request")
    await click(
      (await dialog("Withdraw the request to approve INV-1014?")).getByRole("button", { name: "Withdraw request" })
    )
    expect(await screen.findByText("Request withdrawn")).toBeDefined()
    await headline("Needs approval")
    expect(await choices()).toEqual(["Ask for approval"])
    expect(await screen.findByText(/withdrew the request/)).toBeDefined()
  })

  it("is for whoever asked and for Ada, when it waits on someone else", async () => {
    await askForApproval("alan", "inv-1013")
    await openPage("/invoices/inv-1013", "ada")
    await headline("Waiting for Grace Hopper")
    expect(await choices()).toEqual(["Withdraw request"])

    await openPage("/invoices/inv-1014", "grace")
    await headline("Waiting for Ada Lovelace")
    expect(await choices()).toEqual([])

    await openPage("/invoices/inv-1014", await joinStudioAs("Mary"))
    await headline("Waiting for Ada Lovelace")
    expect(await choices()).toEqual([])
  })
})

describe("when something goes wrong", () => {
  it("says so beside the buttons, and shows what someone else did meanwhile", async () => {
    await openPage("/invoices/inv-1014", "ada")
    await headline("Alan Turing needs your approval")
    const { run } = await approvalFor("ada", "inv-1014")
    await call("alan", `PUT /workflows/runs/${run.id}/cancellation`)
    await press("Approve")

    expect((await (await part("Approval")).findByRole("alert")).textContent).toBe(
      "That step has ended. Look at what's happened since."
    )
    expect(await screen.findByText(/withdrew the request/)).toBeDefined()
    expect((await approvalFor("ada", "inv-1014")).run.state).toBe("cancelled")
  })

  it("can be tried again after the connection was lost", async () => {
    await openPage("/invoices/inv-1014", "ada")
    await headline("Alan Turing needs your approval")
    const connection = lose("PUT", /\/responses\/me$/)
    await press("Approve")
    expect(await (await part("Approval")).findByRole("alert")).toBeDefined()

    connection.mend()
    await press("Approve")
    expect(await screen.findByText("INV-1014 approved")).toBeDefined()
    expect((await part("Approval")).queryByRole("alert")).toBeNull()
  })

  it("sends one answer, however often the button is pressed", async () => {
    await openPage("/invoices/inv-1014", "ada")
    await headline("Alan Turing needs your approval")
    const answers = hold("PUT", /\/responses\/me$/)
    const button = screen.getByRole("button", { name: "Approve" })
    await click(button)
    await waitFor(() => expect(button.getAttribute("aria-disabled")).toBe("true"))
    await clickTwice(button)
    // Nor can it be answered in another way meanwhile.
    await press("Ask for changes")
    await press("Reject")
    expect(screen.queryByRole("dialog")).toBeNull()
    answers.letGo()

    expect(await screen.findByText("INV-1014 approved")).toBeDefined()
    expect(answers.count).toBe(1)
  })

  it("sends a reason once, and looks busy until it's there, however often the button is pressed", async () => {
    await openPage("/invoices/inv-1014", "ada")
    await press("Reject")
    await type("Why are you rejecting it?", "We lost the bid")
    const answers = hold("PUT", /\/responses\/me$/)
    const button = (await dialog("Reject INV-1014")).getByRole("button", { name: "Reject" })
    for (let count = 0; count < 3; count += 1) {
      // Waits for what the press leads to, so a second answer would have been sent by now.
      await click(button)
      expect(button.getAttribute("aria-disabled")).toBe("true")
    }
    answers.letGo()

    expect(await screen.findByText("INV-1014 rejected")).toBeDefined()
    expect(answers.count).toBe(1)
  })
})

it("says when there's nobody to approve it, once the accountant and the owner have left", async () => {
  await db.delete(member).where(inArray(member.userId, [ids.ada, ids.grace]))
  await openPage("/invoices/inv-1013", "alan")
  await press("Ask for approval")

  await headline("There’s nobody to approve this")
  expect((await part("Timeline")).getByText("Nobody to ask")).toBeDefined()
})

describe("an owner with nobody else to ask", () => {
  it("approves an invoice with one press", async () => {
    await openPage("/invoices/bookkeeping-1004", await signInTo(bookkeeping, "grace"))
    await headline("You’re the only one who can approve this")
    expect(await choices()).toEqual(["Approve"])
    expect((await part("Summary")).getByText("Approvers").parentElement?.textContent).toBe("ApproversGrace Hopper")
    await press("Approve")

    expect(await screen.findByText("INV-1004 approved")).toBeDefined()
    await headline("Approved, ready to send")
    expect(await choices()).toEqual(["Mark as sent"])
  })

  it("can still approve it when the approval didn't get through with the request", async () => {
    await openPage("/invoices/bookkeeping-1004", await signInTo(bookkeeping, "grace"))
    const connection = lose("PUT", /\/responses\/me$/)
    await press("Approve")
    expect(await screen.findByText("Asked for approval")).toBeDefined()
    await headline("You’re the only one who can approve this")
    expect(await choices()).toEqual(["Approve"])

    connection.mend()
    await press("Approve")
    expect(await screen.findByText("INV-1004 approved")).toBeDefined()
  })
})
