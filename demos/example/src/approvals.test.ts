import { eq } from "drizzle-orm"
import { describe, expect, it, vi } from "vite-plus/test"
import { addTo, bookkeeping, joinStudioAs, ownerOf } from "../test/organizations"
import { answerApproval, approvalFor, approve, askForApproval, visitorOf, waitingOn } from "../test/steps"
import { as, call, joinAs, type Person } from "../test/visitor"
import { app, db, ids } from "../test/workspace"
import { peopleAsked } from "./approval"
import { postReason } from "./approval-reason.server"
import { loadInvoiceApproval } from "./approvals.functions"
import { member } from "./db/auth-schema"
import { invoice } from "./db/schema"
import { getInvoice, setInvoiceStatus } from "./invoices.functions"
import { getViewer } from "./viewer.functions"

// $1,168.65, and nobody has asked for its approval yet.
const large = "inv-1013"

const setAmount = async (id: string, amount: number) => db.update(invoice).set({ amount }).where(eq(invoice.id, id))
const send = async (who: Person, id: string) => as(who, async () => setInvoiceStatus({ data: { id, status: "sent" } }))
const statusOf = async (id: string) =>
  (await db.select({ status: invoice.status }).from(invoice).where(eq(invoice.id, id)))[0]?.status

/** What the team can read on an invoice, newest last. */
async function commentsOn(id: string, who: Parameters<typeof call>[0] = "ada") {
  const { body } = await call(who, `GET /comments/threads?subjectType=invoice&subjectId=${id}`)
  return body.threads
}

describe("who approves an invoice", () => {
  it("asks Grace, then Ada too, when it's for 1,000.00 or more", async () => {
    await setAmount(large, 100_000)
    await askForApproval("alan", large)
    expect(await waitingOn(large)).toEqual(["Grace Hopper"])

    await answerApproval("grace", large, "approve")
    expect(await waitingOn(large)).toEqual(["Ada Lovelace"])

    await answerApproval("ada", large, "approve")
    expect((await approvalFor("alan", large)).run.state).toBe("approved")
  })

  it("asks only Grace when it's for a cent less", async () => {
    await setAmount(large, 99_999)
    await askForApproval("alan", large)
    await answerApproval("grace", large, "approve")

    expect((await approvalFor("alan", large)).run.state).toBe("approved")
  })

  it("asks only Ada when Grace asked, however large it is", async () => {
    await askForApproval("grace", large)
    expect(await waitingOn(large)).toEqual(["Ada Lovelace"])

    await answerApproval("ada", large, "approve")
    expect((await approvalFor("grace", large)).run.state).toBe("approved")
  })

  it("asks only Grace when Ada asked, however large it is", async () => {
    await askForApproval("ada", large)
    expect(await waitingOn(large)).toEqual(["Grace Hopper"])

    await answerApproval("grace", large, "approve")
    expect((await approvalFor("ada", large)).run.state).toBe("approved")
  })

  it("asks the same people when someone new in the organization asked", async () => {
    await askForApproval(await joinStudioAs("Mary"), large)
    expect(await waitingOn(large)).toEqual(["Grace Hopper"])

    await answerApproval("grace", large, "approve")
    expect(await waitingOn(large)).toEqual(["Ada Lovelace"])
  })

  it("reads the amount again after the check, so Ada is asked once it's large", async () => {
    await setAmount(large, 5000)
    await askForApproval("alan", large)
    await setAmount(large, 500_000)
    await answerApproval("grace", large, "approve")

    expect(await waitingOn(large)).toEqual(["Ada Lovelace"])
  })
})

describe("who approves an invoice where nobody checks them", () => {
  /** Takes someone out of the studio. */
  const leave = async (person: Person) => db.delete(member).where(eq(member.userId, ids[person]))

  it("asks the owner, whatever it's for", async () => {
    await leave("grace")
    await setAmount(large, 100)
    await askForApproval("alan", large)
    expect(await waitingOn(large)).toEqual(["Ada Lovelace"])

    await answerApproval("ada", large, "approve")
    expect((await approvalFor("alan", large)).run.state).toBe("approved")
  })

  it("lets an owner approve what they asked for, when nobody else can", async () => {
    await leave("grace")
    await askForApproval("ada", large)
    expect((await approvalFor("ada", large)).run.state).toBe("running")
    expect(await waitingOn(large)).toEqual(["Ada Lovelace"])
    await expect(send("ada", large)).rejects.toThrow("This isn't approved.")
    expect((await answerApproval("alan", large, "approve")).status).toBe(403)

    await answerApproval("ada", large, "approve")
    await send("ada", large)
    expect(await statusOf(large)).toBe("sent")
  })

  it("asks another owner instead, once there is one", async () => {
    await leave("grace")
    const kim = await joinStudioAs("Kim", "owner")
    await askForApproval("ada", large)
    expect(await waitingOn(large)).toEqual(["Kim"])
    expect((await answerApproval("ada", large, "approve")).status).toBe(403)

    expect((await answerApproval(kim, large, "approve")).status).toBe(200)
    expect((await approvalFor("ada", large)).run.state).toBe("approved")
  })

  it("works in an organization someone just made", async () => {
    const owner = await ownerOf("Corner Bakery", "Sam")
    const { organization } = (await as(owner, async () => getViewer()))!
    await db.update(invoice).set({ orgId: organization!.id, number: "INV-0001" }).where(eq(invoice.id, large))

    const { body } = await askForApproval(owner, large)
    expect(body.run).toMatchObject({ state: "running", step: { key: "own" } })
    await call(owner, `PUT /workflows/steps/${body.run.step.id}/responses/me`, { decision: "approve" })
    await as(owner, async () => setInvoiceStatus({ data: { id: large, status: "sent" } }))
    expect(await statusOf(large)).toBe("sent")
  })

  it("keeps an invoice from being approved by someone with the role elsewhere", async () => {
    // Hopper Bookkeeping's accountant isn't the studio's.
    await leave("grace")
    const kim = await addTo(bookkeeping, await joinAs("Kim"), "accountant")
    await askForApproval("alan", large)

    expect(await waitingOn(large)).toEqual(["Ada Lovelace"])
    expect((await answerApproval(kim, large, "approve")).status).toBe(404)
  })
})

describe("who can't", () => {
  it.each([["alan"], ["ada"], [null]] as const)("refuses an approval from %s while it waits on Grace", async (who) => {
    await askForApproval("alan", large)

    expect((await answerApproval(who, large, "approve")).status).toBe(who ? 403 : 401)
    expect(await waitingOn(large)).toEqual(["Grace Hopper"])
  })

  it("refuses Grace once it waits on Ada", async () => {
    // INV-1014 is one that Grace has checked.
    const refused = await answerApproval("grace", "inv-1014", "reject", "On second thought")

    expect(refused).toMatchObject({ status: 403, body: { error: { message: "This step isn't waiting on you." } } })
    expect(await waitingOn("inv-1014")).toEqual(["Ada Lovelace"])
  })

  it("refuses to ask about an invoice that has left drafts", async () => {
    expect(await askForApproval("alan", "inv-1009")).toMatchObject({
      status: 403,
      body: { error: { message: "You can't start this." } }
    })
  })

  it("refuses to ask twice", async () => {
    await askForApproval("alan", large)

    expect((await askForApproval("grace", large)).status).toBe(409)
  })

  it("keeps an approval from a visitor with a link, whatever the link allows", async () => {
    const visitor = await visitorOf("inv-1014", "comment")

    expect(await approvalFor(visitor, "inv-1014")).toMatchObject({ run: null, viewer: { canStart: false } })
    expect((await askForApproval(await visitorOf(large, "comment"), large)).status).toBe(401)
    const { store, plan } = await as(visitor, async () => loadInvoiceApproval({ data: { invoiceId: "inv-1014" } }))
    expect(JSON.stringify(store)).not.toContain("Alan")
    expect(plan).toBeNull()
  })
})

describe("sending an invoice", () => {
  it("refuses a draft that nobody approved, and leaves it a draft", async () => {
    await expect(send("ada", large)).rejects.toThrow("This isn't approved.")
    expect(await statusOf(large)).toBe("draft")
  })

  it("refuses a draft that still waits on Ada", async () => {
    await expect(send("alan", "inv-1014")).rejects.toThrow("This isn't approved.")
  })

  it.each(["paid", "overdue"] as const)("refuses to skip the approval by marking a draft as %s", async (status) => {
    await expect(as("ada", async () => setInvoiceStatus({ data: { id: large, status } }))).rejects.toThrow(
      "This isn't approved."
    )
    expect(await statusOf(large)).toBe("draft")
  })

  it("sends a draft that everyone approved", async () => {
    await approve(large)
    await send("alan", large)

    expect(await statusOf(large)).toBe("sent")
  })

  it("still counts an approval after a sent invoice goes back to drafts", async () => {
    await approve(large)
    await send("alan", large)
    await as("alan", async () => setInvoiceStatus({ data: { id: large, status: "draft" } }))
    await send("alan", large)

    expect(await statusOf(large)).toBe("sent")
  })
})

describe("asking for changes and rejecting", () => {
  it.each(["changes", "reject"] as const)("refuses to answer %s without a reason", async (decision) => {
    await askForApproval("alan", large)

    for (const note of [undefined, "  "]) {
      expect(await answerApproval("grace", large, decision, note)).toMatchObject({
        status: 400,
        body: { error: { message: "Add a reason." } }
      })
    }
    expect(await waitingOn(large)).toEqual(["Grace Hopper"])
  })

  it("sends it back to whoever asked, and starts from the check again once they have", async () => {
    await answerApproval("ada", "inv-1014", "changes", "Which rate did we quote?")
    expect(await waitingOn("inv-1014")).toEqual(["Alan Turing"])
    await expect(send("alan", "inv-1014")).rejects.toThrow("This isn't approved.")

    await answerApproval("alan", "inv-1014", "approve")
    expect(await waitingOn("inv-1014")).toEqual(["Grace Hopper"])
  })

  it("ends a request that's rejected, and lets someone ask again", async () => {
    await answerApproval("ada", "inv-1014", "reject", "We lost the bid")
    expect(await approvalFor("alan", "inv-1014")).toMatchObject({
      run: { state: "rejected" },
      viewer: { canStart: true }
    })

    await askForApproval("alan", "inv-1014")
    expect(await waitingOn("inv-1014")).toEqual(["Grace Hopper"])
  })

  it.each([
    ["changes", "changes"],
    ["reject", "reject"]
  ] as const)("posts the reason for %s as that person's comment, for the team only", async (decision, kept) => {
    await askForApproval("alan", large)
    await answerApproval("grace", large, decision, "  Wrong rate, see @[user:ada]\nAsk Alan ")

    const [thread, ...others] = await commentsOn(large)
    expect(others).toEqual([])
    expect(thread).toMatchObject({
      visibility: "team",
      metadata: { decision: kept },
      createdBy: ids.grace
    })
    const { body } = await call("ada", `GET /comments/threads/${thread.id}/comments`)
    // What she typed isn't a mention, though it looks like one.
    expect(body.comments.map((comment: { text: string }) => comment.text)).toEqual([
      "Wrong rate, see \\@[user:ada]\nAsk Alan"
    ])
    expect(await commentsOn(large, await visitorOf(large, "comment"))).toEqual([])
  })

  it("posts nothing for an approval, even with a note", async () => {
    await askForApproval("alan", large)
    await answerApproval("grace", large, "approve", "Looks right")

    expect(await commentsOn(large)).toEqual([])
  })
})

describe("withdrawing a request", () => {
  const withdraw = async (who: Parameters<typeof call>[0]) => {
    const { run } = await approvalFor("ada", "inv-1014")
    return (await call(who, `PUT /workflows/runs/${run.id}/cancellation`)).status
  }

  it.each(["alan", "ada"] as const)("lets %s withdraw what Alan asked for", async (who) => {
    expect(await withdraw(who)).toBe(200)
    expect((await approvalFor("alan", "inv-1014")).run.state).toBe("cancelled")
  })

  it("refuses anyone else", async () => {
    expect(await withdraw("grace")).toBe(403)
    expect(await withdraw(null)).toBe(401)
    expect(await waitingOn("inv-1014")).toEqual(["Ada Lovelace"])
  })
})

describe("the plan of a request", () => {
  const planOf = async (who: Person, id: string) =>
    as(who, async () => {
      const { plan } = await loadInvoiceApproval({ data: { invoiceId: id } })
      const { approvers } = (await getInvoice({ data: { id } }))!
      const { run } = await approvalFor(who, id)
      return plan?.steps.map((step) => [
        step.key,
        peopleAsked(step, approvers, run.starter.userId).map(({ name }) => name)
      ])
    })

  it("plans every step as whoever asked, whoever is reading", async () => {
    await askForApproval("grace", large)

    // Asked by Alan, it goes to Grace and then Ada. Asked by Grace, it only goes to Ada.
    expect(await planOf("alan", large)).toEqual([["owner", ["Ada Lovelace"]]])
    expect(await planOf("ada", "inv-1014")).toEqual([
      ["check", ["Grace Hopper"]],
      ["owner", ["Ada Lovelace"]]
    ])
  })

  it("has no plan when nobody has asked, or it's decided", async () => {
    expect(await planOf("alan", large)).toBeUndefined()
    await approve(large)
    expect(await planOf("alan", large)).toBeUndefined()
  })
})

it("posts the reason later when it can't be posted with the answer", async () => {
  await askForApproval("alan", large)
  const { createThread } = app.api.comments
  const post = vi.spyOn(app.api.comments, "createThread").mockRejectedValueOnce(new Error("The disk is full."))
  await answerApproval("grace", large, "reject", "Wrong customer")
  expect((await approvalFor("ada", large)).run.state).toBe("rejected")
  expect(await commentsOn(large)).toEqual([])

  post.mockImplementation(createThread)
  vi.setSystemTime(Date.now() + 60 * 60_000)
  await app.deliverEvents()
  expect(await commentsOn(large)).toHaveLength(1)
})

it("posts one comment when an answer's event arrives twice, and keeps what it was edited to since", async () => {
  await askForApproval("alan", large)
  await answerApproval("grace", large, "reject", "Wrong customer")
  const [{ id }] = await commentsOn(large)
  const { run } = await approvalFor("ada", large)
  const arriveAgain = async () => postReason({ run, response: run.steps[0].responses[0] } as never, new Date())

  await arriveAgain()
  await call("grace", `PATCH /comments/comments/${id}`, { text: "Wrong address" })
  await arriveAgain()

  expect(await commentsOn(large)).toHaveLength(1)
  const { body } = await call("ada", `GET /comments/threads/${id}/comments`)
  expect(body.comments.map((comment: { text: string }) => comment.text)).toEqual(["Wrong address"])
})
