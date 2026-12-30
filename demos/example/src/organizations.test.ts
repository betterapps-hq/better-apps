// What people in one organization can't reach in another: every read and change, asked for the way a page would.
import { eq } from "drizzle-orm"
import { describe, expect, it, vi } from "vite-plus/test"
import { addTo, bookkeeping, joinStudioAs, ownerOf, signInTo, studio, switchTo } from "../test/organizations"
import { answerApproval, approvalFor, askForApproval, shareInvoice } from "../test/steps"
import { as, browserOf, call, joinAs, signInAs, Visitor, type Someone } from "../test/visitor"
import { db, ids } from "../test/workspace"
import { loadInvoiceActivity } from "./activity.functions"
import { loadCommentCounts, loadInvoiceComments } from "./comments.functions"
import { member } from "./db/auth-schema"
import { invoice } from "./db/schema"
import { getInvoice, listInvoices, setInvoiceStatus } from "./invoices.functions"
import { listNotes } from "./notes.functions"

const subject = (id: string) => ({ subjectType: "invoice", subjectId: id })
const idsFor = async (who: Someone) => (await as(who, async () => listInvoices()))?.map(({ id }) => id)
const statusOf = async (id: string) => (await db.select().from(invoice).where(eq(invoice.id, id)))[0]?.status

/** The studio's own people see all of this on INV-1012, a sent invoice. */
const sent = "inv-1012"
/** And this is a draft of theirs that waits on Ada. */
const draft = "inv-1014"

/** Everyone who isn't acting in the studio, by why not. */
const outsiders: [string, () => Promise<Visitor>][] = [
  ["someone in another organization", async () => ownerOf("Corner Bakery", "Sam")],
  ["the studio's accountant, while in their own organization", async () => signInTo(bookkeeping, "grace")],
  ["someone without an organization", async () => joinAs("Mary")],
  [
    "someone who has left the studio",
    async () => {
      const kim = await joinStudioAs("Kim", "owner")
      await db.delete(member).where(eq(member.id, `${studio}-${await userIdOf(kim)}`))
      return kim
    }
  ]
]

async function userIdOf(visitor: Visitor): Promise<string> {
  const { user } = (await (await visitor.send("/api/auth/get-session")).json()) as { user: { id: string } }
  return user.id
}

const unseen = "you can't see it"
const isRefused = ({ status }: { status: number }) => status === 403 || status === 404

/** Puts a file on an invoice, and gives back its id. */
async function addFile(id: string): Promise<string> {
  const { body } = await call("alan", "POST /attachments/files", {
    ...subject(id),
    name: "secret.txt",
    contentType: "text/plain",
    size: 4
  })
  await browserOf("alan").send(body.upload.url, { method: "PUT", headers: body.upload.headers, body: "Paid" })
  await call("alan", `PUT /attachments/files/${body.file.id}/completion`, {})
  return body.file.id
}

describe.each(outsiders)("%s", (_, enter) => {
  it("doesn't see the studio's invoices, or change them", async () => {
    const outsider = await enter()

    expect((await idsFor(outsider))!.filter((id) => id.startsWith("inv-"))).toEqual([])
    await expect(as(outsider, async () => getInvoice({ data: { id: sent } }))).rejects.toMatchObject({
      isNotFound: true
    })
    await expect(
      as(outsider, async () => setInvoiceStatus({ data: { id: sent, status: "paid" } }))
    ).rejects.toMatchObject({ isNotFound: true })
    expect(await statusOf(sent)).toBe("sent")
    expect(await as(outsider, async () => loadInvoiceActivity({ data: { invoiceId: sent } }))).toEqual([])
  })

  it("doesn't read or write the comments, or react to them", async () => {
    const { body } = await call("alan", `GET /comments/threads?subjectType=invoice&subjectId=${sent}`)
    const threadId = body.threads[0].id
    const outsider = await enter()

    const read = await call(outsider, `GET /comments/threads?subjectType=invoice&subjectId=${sent}`)
    expect(read.body.threads ?? []).toEqual([])
    await expect(as(outsider, async () => loadInvoiceComments({ data: { invoiceId: sent } }))).rejects.toThrow(unseen)
    const { counts } = await as(outsider, async () => loadCommentCounts({ data: { invoiceIds: [sent] } }))
    expect(Object.values(counts).filter((count) => count.state === "ready" && count.total > 0)).toEqual([])
    const people = `GET /comments/subjects/invoice/${sent}/mention-suggestions?query=a` as const
    expect(isRefused(await call(outsider, people))).toBe(true)

    const onComment = `/reactions/subjects/comments.comment/${threadId}/reactions/${encodeURIComponent("👍")}` as const
    for (const [action, sentBody] of [
      [`GET /comments/threads/${threadId}`],
      [`GET /comments/threads/${threadId}/comments`],
      ["POST /comments/threads", { ...subject(sent), comment: { text: "Hello" } }],
      [`POST /comments/threads/${threadId}/comments`, { text: "Hello" }],
      [`PATCH /comments/comments/${threadId}`, { text: "Hello" }],
      [`DELETE /comments/comments/${threadId}`],
      [`DELETE /comments/threads/${threadId}`],
      [`PUT /comments/threads/${threadId}/resolution`],
      [`PUT ${onComment}/reactors/me`],
      [`GET ${onComment}/reactors`],
      [`DELETE ${onComment}`]
    ] as [Parameters<typeof call>[1], unknown?][]) {
      expect([action, isRefused(await call(outsider, action, sentBody))]).toEqual([action, true])
    }
  })

  it("doesn't see, add or take off files", async () => {
    const fileId = await addFile(sent)
    const outsider = await enter()

    const listed = await call(outsider, `GET /attachments?subjectType=invoice&subjectIds=${sent}`)
    expect(JSON.stringify(listed.body)).not.toContain("secret.txt")
    for (const [action, sentBody] of [
      [`GET /attachments/files/${fileId}`],
      [`DELETE /attachments/files/${fileId}`],
      [`DELETE /attachments/subjects/invoice/${sent}/files/${fileId}`],
      [`POST /attachments/subjects/invoice/${sent}/files`, { fileIds: [fileId] }],
      ["POST /attachments/files", { ...subject(sent), name: "a.txt", contentType: "text/plain", size: 4 }]
    ] as [Parameters<typeof call>[1], unknown?][]) {
      const { status } = await call(outsider, action, sentBody)
      expect([action, status >= 400 && status < 500]).toEqual([action, true])
    }
    const { body } = await call("alan", `GET /attachments?subjectType=invoice&subjectIds=${sent}`)
    expect(JSON.stringify(body)).toContain("secret.txt")
  })

  it("doesn't see, start, answer or withdraw approvals", async () => {
    const { run } = await approvalFor("ada", draft)
    const outsider = await enter()

    // Workflows shows whoever answered a request that it exists, wherever they are, but not its people or its steps.
    const read = await approvalFor(outsider, draft)
    expect(read.run?.steps ?? []).toEqual([])
    expect(JSON.stringify(read)).not.toMatch(/Alan|Ada/)
    expect(isRefused(await askForApproval(outsider, "inv-1013"))).toBe(true)
    for (const [action, sentBody] of [
      [`GET /workflows/runs/${run.id}/history`],
      [`PUT /workflows/runs/${run.id}/cancellation`],
      [`PUT /workflows/steps/${run.step.id}/responses/me`, { decision: "approve" }],
      ["POST /workflows/previews", { ...subject(draft), flow: "invoice-approval" }]
    ] as [Parameters<typeof call>[1], unknown?][]) {
      expect([action, isRefused(await call(outsider, action, sentBody))]).toEqual([action, true])
    }
    expect((await approvalFor("ada", draft)).run.state).toBe("running")
  })

  it("doesn't see, make or change links", async () => {
    const { id } = await shareInvoice(sent, "view")
    const outsider = await enter()

    expect((await call(outsider, "GET /short-links")).body.links ?? []).toEqual([])
    const listed = await call(outsider, `GET /short-links?subjectType=invoice&subjectId=${sent}`)
    expect(listed.body.links ?? []).toEqual([])
    expect(isRefused(await call(outsider, "POST /short-links", { target: subject(sent), grantsView: true }))).toBe(true)
    for (const [action, sentBody] of [
      [`GET /short-links/${id}`],
      [`PATCH /short-links/${id}`, { enabled: false }],
      [`DELETE /short-links/${id}`],
      [`GET /short-links/${id}/daily-clicks?from=2026-11-01&to=2026-11-06`]
    ] as [Parameters<typeof call>[1], unknown?][]) {
      expect([action, isRefused(await call(outsider, action, sentBody))]).toEqual([action, true])
    }
  })

  it("doesn't see or change the domains", async () => {
    const { body } = await call("ada", "POST /domains", { kind: "subdomain", label: "studio" })
    const outsider = await enter()

    expect((await call(outsider, "GET /domains")).body.domains ?? []).toEqual([])
    for (const [action, sentBody] of [
      [`GET /domains/${body.domain.id}`],
      [`PATCH /domains/${body.domain.id}`, { primary: true }],
      [`POST /domains/${body.domain.id}/checks`, {}],
      [`DELETE /domains/${body.domain.id}`]
    ] as [Parameters<typeof call>[1], unknown?][]) {
      expect([action, isRefused(await call(outsider, action, sentBody))]).toEqual([action, true])
    }
    expect((await call("ada", "GET /domains")).body.domains).toHaveLength(1)
  })

  it("doesn't read the notes", async () => {
    await call("alan", "POST /notes", { text: "Call the printer" })

    expect(await as(await enter(), async () => listNotes())).toEqual([])
  })
})

describe("someone in two organizations", () => {
  it("has each one's own invoices, and what they can do there", async () => {
    const grace = await signInAs("grace")
    expect(await idsFor(grace)).toHaveLength(15)

    await switchTo(bookkeeping, grace)
    expect(await idsFor(grace)).toEqual([
      "bookkeeping-1004",
      "bookkeeping-1003",
      "bookkeeping-1001",
      "bookkeeping-1002"
    ])
    expect((await call(grace, "POST /domains", { kind: "subdomain", label: "hopper" })).status).toBe(201)

    await switchTo(studio, grace)
    expect((await call(grace, "GET /domains")).body.domains).toEqual([])
    expect((await call(grace, "POST /domains", { kind: "subdomain", label: "studio" })).status).toBe(403)
    await expect(as(grace, async () => getInvoice({ data: { id: "bookkeeping-1003" } }))).rejects.toMatchObject({
      isNotFound: true
    })
  })

  it("can't open one they aren't in", async () => {
    await expect(signInTo(bookkeeping, "ada")).rejects.toThrow(/refused to set-active/)
  })

  it("isn't counted as waiting on by the one they aren't in", async () => {
    const waiting = async (who: Someone) => (await call(who, "GET /workflows/inbox-count")).body.count
    const kim = await addTo(bookkeeping, await joinStudioAs("Kim", "accountant"), "accountant")
    await askForApproval("alan", "inv-1013")

    expect(await waiting(kim)).toBe(0)
    await switchTo(studio, kim)
    expect(await waiting(kim)).toBe(1)
  })

  it("mentions only people in the one they're in", async () => {
    const suggested = async (who: Someone, id: string, query: string) =>
      (await call(who, `GET /comments/subjects/invoice/${id}/mention-suggestions?query=${query}`)).body.users.map(
        ({ name }: { name: string }) => name
      )
    await addTo(bookkeeping, await joinAs("Kim"))
    const grace = await signInTo(bookkeeping, "grace")

    expect(await suggested(grace, "bookkeeping-1003", "ki")).toEqual(["Kim"])
    expect(await suggested(grace, "bookkeeping-1003", "al")).toEqual([])
    expect(await suggested("alan", sent, "ki")).toEqual([])
  })
})

describe("a link to an invoice", () => {
  it("shows it to someone in another organization, and nothing that's for the team", async () => {
    await call("grace", "POST /comments/threads", {
      ...subject(draft),
      comment: { text: "They always pay late" },
      visibility: "team"
    })
    const outsider = await ownerOf("Corner Bakery", "Sam")
    await outsider.send((await shareInvoice(draft, "view")).address)

    expect(await as(outsider, async () => getInvoice({ data: { id: draft } }))).toMatchObject({
      id: draft,
      isTeam: false,
      organization: { name: "Better Apps Studio" },
      approvers: { accountant: [], owner: [] }
    })
    expect(await as(outsider, async () => loadInvoiceActivity({ data: { invoiceId: draft } }))).toEqual([])
    const snapshot = await as(outsider, async () => loadInvoiceComments({ data: { invoiceId: draft } }))
    expect(JSON.stringify(snapshot)).not.toContain("They always pay late")
    expect(await idsFor(outsider)).toEqual([])
    await expect(
      as(outsider, async () => setInvoiceStatus({ data: { id: draft, status: "draft" } }))
    ).rejects.toMatchObject({ isNotFound: true })
    expect(isRefused(await call(outsider, "POST /short-links", { target: subject(draft), grantsView: true }))).toBe(
      true
    )
    expect(isRefused(await askForApproval(outsider, draft))).toBe(true)
  })

  it.each(outsiders)("that's only for its organization refuses %s", async (_, enter) => {
    const outsider = await enter()
    const opened = await outsider.send((await shareInvoice(sent, "organization")).address)
    expect(opened.headers.get("location")).toContain(`/invoices/${sent}`)

    await expect(as(outsider, async () => getInvoice({ data: { id: sent } }))).rejects.toMatchObject({
      isNotFound: true
    })
    expect(await as(outsider, async () => loadInvoiceActivity({ data: { invoiceId: sent } }))).toEqual([])
    await expect(as(outsider, async () => loadInvoiceComments({ data: { invoiceId: sent } }))).rejects.toThrow(unseen)
  })

  it("that's only for its organization opens for the people in it", async () => {
    const alan = await signInAs("alan")
    await alan.send((await shareInvoice(sent, "organization")).address)

    expect(await as(alan, async () => getInvoice({ data: { id: sent } }))).toMatchObject({ id: sent, isTeam: true })
  })

  it("can't be made for anyone who's signed in, whatever organization they're in", async () => {
    const link = { target: subject(sent), grantsView: true, signIn: true }

    expect(isRefused(await call("ada", "POST /short-links", link))).toBe(true)
  })

  it("lets them comment when it says so", async () => {
    const outsider = await ownerOf("Corner Bakery", "Sam")
    await outsider.send((await shareInvoice(sent, "comment")).address)
    const written = { ...subject(sent), comment: { text: "Thank you" } }

    expect((await call(outsider, "POST /comments/threads", written)).status).toBe(201)
    expect(isRefused(await call(outsider, "POST /comments/threads", { ...written, visibility: "team" }))).toBe(true)
  })

  it("still lets a visitor without an account see only that invoice", async () => {
    const grace = await signInTo(bookkeeping, "grace")
    const guest = new Visitor()
    await guest.send((await shareInvoice("bookkeeping-1003", "view", grace)).address)

    expect(await as(guest, async () => getInvoice({ data: { id: "bookkeeping-1003" } }))).toMatchObject({
      isTeam: false
    })
    expect(await as(guest, async () => getInvoice({ data: { id: "bookkeeping-1001" } }))).toBeNull()
    expect(await as(guest, async () => getInvoice({ data: { id: sent } }))).toBeNull()
  })

  it("opens on its own organization's domain, and not on another's", async () => {
    const grace = await signInTo(bookkeeping, "grace")
    await call(grace, "POST /domains", { kind: "subdomain", label: "hopper" })
    const hoppers = new URL((await shareInvoice("bookkeeping-1003", "view", grace)).address)
    const studios = new URL((await shareInvoice(sent, "view")).address)

    expect([hoppers.host, studios.host]).toEqual([
      "hopper.better-invoices.localhost",
      "btap.app.better-invoices.localhost"
    ])
    expect((await new Visitor().send(hoppers)).status).toBe(302)
    expect((await new Visitor().send(new URL(studios.pathname, hoppers))).status).toBe(404)
  })
})

describe("someone who asked for an approval and has left", () => {
  it("can't withdraw it, or send it in again after changes", async () => {
    const kim = await joinStudioAs("Kim")
    await askForApproval(kim, "inv-1013")
    await db.delete(member).where(eq(member.userId, await userIdOf(kim)))
    const { run } = await approvalFor("ada", "inv-1013")
    expect((await call(kim, `PUT /workflows/runs/${run.id}/cancellation`)).status).toBe(404)

    await answerApproval("grace", "inv-1013", "changes", "Wrong rate")
    expect((await answerApproval(kim, "inv-1013", "approve")).status).toBe(404)
    expect((await approvalFor(kim, "inv-1013")).run?.steps ?? []).toEqual([])
    expect((await call("ada", `PUT /workflows/runs/${run.id}/cancellation`)).status).toBe(200)
  })
})

it("starts a new organization with nothing in it", async () => {
  const sam = await ownerOf("Café Luna", "Sam")

  expect(await idsFor(sam)).toEqual([])
  expect((await call(sam, "GET /domains")).body.domains).toEqual([])
  expect(await as(sam, async () => listNotes())).toEqual([])
  await call(sam, "POST /notes", { text: "Buy flour" })
  expect((await as("ada", async () => listNotes()))!.map(({ text }) => text)).not.toContain("Buy flour")
})

it("keeps notes from someone without an organization", async () => {
  expect(await call(await joinAs("Mary"), "POST /notes", { text: "Hi" })).toMatchObject({
    status: 403,
    body: { error: { message: "Create an organization to add notes." } }
  })
})

it("knows the studio's people by their membership", async () => {
  vi.setSystemTime("2026-11-06T12:01:00Z")
  await db.update(member).set({ role: "owner" }).where(eq(member.userId, ids.alan))

  expect((await call("alan", "POST /domains", { kind: "subdomain", label: "studio" })).status).toBe(201)
})
