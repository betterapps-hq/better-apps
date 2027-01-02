import { describe, expect, it, vi } from "vite-plus/test"
import { joinStudioAs, signInTo } from "../test/organizations"
import { shareInvoice, visitorOf } from "../test/steps"
import { as, browserOf, call, joinAs, Visitor, type Person, type Someone } from "../test/visitor"
import { ids } from "../test/workspace"
import { loadCommentCounts, loadInvoiceComments } from "./comments.functions"
import { identity } from "./identity.server"
import { listNotes } from "./notes.functions"
import { getViewer } from "./viewer.functions"

const invoice = (id: string) => ({ subjectType: "invoice", subjectId: id })
const says = (text: string) => ({ comment: { text } })

/** The threads that someone can read on an invoice, by what starts each. */
async function threadsFor(who: Someone, id: string): Promise<string[]> {
  const { body } = await call(who, `GET /comments/threads?subjectType=invoice&subjectId=${id}`)
  const texts = await Promise.all(
    (body.threads ?? []).map(async (thread: { id: string }) => {
      const { body: page } = await call(who, `GET /comments/threads/${thread.id}/comments`)
      return page.comments[0].text
    })
  )
  return texts
}

/** Starts a thread as someone, saying who the page showed them as. */
async function comment(who: Someone, id: string, text: string, extra: object = {}) {
  const { body } = await call(who, `GET /comments/threads?subjectType=invoice&subjectId=${id}`)
  const author = body.viewer?.author
  return call(
    who,
    "POST /comments/threads",
    { ...invoice(id), ...says(text), ...extra },
    author ? { "shown-author": JSON.stringify(author) } : undefined
  )
}

it("shows invoice viewers to teammates only and never grants document editing", async () => {
  const visitor = await visitorOf("inv-1009", "view")
  const grants: unknown[] = []
  const transport = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    const request = new Request(url, init)
    const body = await request.json()
    if (request.method === "PUT") {
      if (!body || typeof body !== "object" || !("key" in body)) {
        throw new Error("Missing room key")
      }
      return Response.json({ key: body.key, generation: "a".repeat(32), epoch: 1 })
    }
    grants.push(body)
    return Response.json({ ticket: "test" })
  })
  const join = (who: Someone) => call(who, "POST /collaboration/subjects/invoice/inv-1009/tickets", { tab: "local" })
  try {
    expect((await join(visitor)).status).toBe(401)
    expect(grants).toEqual([])
    expect((await join("alan")).body).toMatchObject({ ticket: "test" })
    expect(grants).toMatchObject([{ name: "Alan Turing", edit: false, schema: [], seed: [], hidden: false }])
  } finally {
    transport.mockRestore()
  }
})

describe("comments", () => {
  it("shows a visitor what everyone can read, and never what's for the team", async () => {
    await comment("grace", "inv-1012", "They always pay late", { visibility: "team" })

    expect(await threadsFor("alan", "inv-1012")).toEqual([
      "They always pay late",
      "Sent along with the design system handoff."
    ])
    const visitor = await visitorOf("inv-1012", "comment")
    expect(await threadsFor(visitor, "inv-1012")).toEqual(["Sent along with the design system handoff."])
    const snapshot = await as(visitor, async () => loadInvoiceComments({ data: { invoiceId: "inv-1012" } }))
    expect(JSON.stringify(snapshot)).not.toContain("They always pay late")
  })

  it("lets a visitor comment only when their link says so", async () => {
    expect((await comment(await visitorOf("inv-1012", "comment"), "inv-1012", "Thank you")).status).toBe(201)
    expect((await comment(await visitorOf("inv-1009", "view"), "inv-1009", "Thank you")).status).toBe(403)
    expect((await comment(null, "inv-1009", "Thank you")).status).toBe(401)
  })

  it("keeps a visitor's comments from being for the team", async () => {
    const refused = await comment(await visitorOf("inv-1012", "comment"), "inv-1012", "Hi", { visibility: "team" })

    expect(refused.status).toBe(401)
    expect(await threadsFor("ada", "inv-1012")).toEqual(["Sent along with the design system handoff."])
  })

  it("lets people change their own comments, and only Ada delete someone else's", async () => {
    const { body } = await comment("alan", "inv-1013", "Rate agreed by phone")
    const path = `/comments/comments/${body.comment.id}` as const

    expect((await call("grace", `PATCH ${path}`, { text: "Rate not agreed" })).status).toBe(403)
    expect((await call("ada", `PATCH ${path}`, { text: "Rate not agreed" })).status).toBe(403)
    expect((await call("grace", `DELETE ${path}`)).status).toBe(403)
    expect((await call("alan", `PATCH ${path}`, { text: "Rate agreed by email" })).status).toBe(200)
    expect(await threadsFor("grace", "inv-1013")).toEqual(["Rate agreed by email"])
    expect((await call("ada", `DELETE ${path}`)).status).toBe(200)
    expect(await threadsFor("grace", "inv-1013")).toEqual([])
  })

  it("suggests nobody to a visitor, who'd learn who works here", async () => {
    const path = "/comments/subjects/invoice/inv-1012/mention-suggestions?query=a" as const

    expect((await call("alan", `GET ${path}`)).body.users.map(({ name }: { name: string }) => name)).toContain(
      "Ada Lovelace"
    )
    expect((await call(await visitorOf("inv-1012", "comment"), `GET ${path}`)).status).toBe(403)
  })

  it("counts an invoice's open threads for the list", async () => {
    const { counts } = await as("ada", async () =>
      loadCommentCounts({ data: { invoiceIds: ["inv-1002", "inv-1004"] } })
    )

    // Both of INV-1002's are open, and INV-1004's is resolved.
    expect(Object.values(counts)).toEqual([
      { state: "ready", open: 2, total: 2 },
      { state: "ready", open: 0, total: 1 }
    ])
  })
})

describe("reactions", () => {
  const react = async (who: Someone, id: string, emoji: string) =>
    call(who, `PUT /reactions/subjects/comments.comment/${id}/reactions/${encodeURIComponent(emoji)}/reactors/me`)

  it("keeps one of the four emoji from each person, the last they chose", async () => {
    const { body } = await comment("alan", "inv-1013", "Approved by the client")
    await react("grace", body.comment.id, "👍")
    await react("grace", body.comment.id, "🎉")

    const { body: read } = await call(
      "ada",
      `GET /reactions?subjectType=comments.comment&subjectIds=${body.comment.id}`
    )

    expect(JSON.stringify(read)).toContain("🎉")
    expect(JSON.stringify(read)).not.toContain("👍")
    expect((await react("ada", body.comment.id, "💩")).status).toBe(400)
  })

  it("lets only Ada remove other people's", async () => {
    const { body } = await comment("alan", "inv-1013", "Approved by the client")
    await react("grace", body.comment.id, "👍")
    const remove = async (who: Person) =>
      (await call(who, `DELETE /reactions/subjects/comments.comment/${body.comment.id}/reactions`)).status

    expect(await remove("alan")).toBe(403)
    expect(await remove("ada")).toBe(200)
  })
})

describe("short links", () => {
  /** Where opening a link leads, in someone's browser. */
  const opened = async (visitor: Visitor, address: string) => (await visitor.send(address)).headers.get("location")

  it("open the invoice on the app's own address, from btap.app", async () => {
    const { address } = await shareInvoice("inv-1009", "view")

    expect(address).toMatch(/^https:\/\/btap\.app\.better-invoices\.localhost\/s\/\w+$/)
    expect(await opened(new Visitor(), address)).toBe("https://better-invoices.localhost/invoices/inv-1009")
  })

  it("don't open on a host that isn't the app's", async () => {
    const { address } = await shareInvoice("inv-1009", "view")
    const elsewhere = address.replace("btap.app", "evil.example")

    expect((await new Visitor().send(elsewhere)).status).toBe(404)
  })

  it("are for signed-in people to make and list", async () => {
    const visitor = await visitorOf("inv-1009", "comment")

    for (const who of [null, visitor]) {
      const made = await call(who, "POST /short-links", { target: invoice("inv-1009"), metadata: { canComment: true } })
      expect(made.status).toBe(401)
    }
  })

  it("are for whoever made them and Ada to list and change", async () => {
    const { id } = await shareInvoice("inv-1009", "view", "alan")
    const listed = async (who: Person) =>
      (await call(who, "GET /short-links?subjectType=invoice&subjectId=inv-1009")).body.links.map(
        (link: { id: string }) => link.id
      )
    expect([await listed("alan"), await listed("ada"), await listed("grace")]).toEqual([[id], [id], []])

    expect((await call("grace", `PATCH /short-links/${id}`, { enabled: false })).status).toBe(404)
    expect((await call("grace", `DELETE /short-links/${id}`)).status).toBe(404)
    expect((await call("alan", `PATCH /short-links/${id}`, { enabled: false })).body.link.enabled).toBe(false)
    expect((await call("ada", `PATCH /short-links/${id}`, { enabled: true })).body.link.enabled).toBe(true)
  })
})

describe("files", () => {
  const add = async (who: Someone, contentType: string, size = 4, id = "inv-1009") =>
    call(who, "POST /attachments/files", { ...invoice(id), name: "a.file", contentType, size })

  it.each([
    ["application/pdf", 201],
    ["image/png", 201],
    ["text/csv", 201],
    ["text/plain", 201],
    ["application/zip", 400],
    ["text/html", 400]
  ])("takes or refuses a %s on an invoice", async (contentType, status) => {
    expect((await add("alan", contentType)).status).toBe(status)
  })

  it("takes a file of 10 MB, and refuses one that's a byte larger", async () => {
    expect((await add("alan", "text/plain", 10 * 1024 * 1024)).status).toBe(201)
    expect((await add("alan", "text/plain", 10 * 1024 * 1024 + 1)).status).toBe(413)
  })

  it("is only for whoever added it and Ada to take off", async () => {
    /** Uploads a file onto the invoice as Alan, the way the Files panel does. */
    async function upload() {
      const { body } = await add("alan", "text/plain")
      const { url, headers } = body.upload
      expect((await browserOf("alan").send(url, { method: "PUT", headers, body: "Paid" })).ok).toBe(true)
      expect((await call("alan", `PUT /attachments/files/${body.file.id}/completion`, {})).status).toBe(200)
      return `DELETE /attachments/subjects/invoice/inv-1009/files/${body.file.id}` as const
    }

    const first = await upload()
    expect((await call("grace", first)).status).toBe(403)
    expect((await call(await visitorOf("inv-1009", "comment"), first)).status).toBe(401)
    expect((await call("alan", first)).status).toBe(204)
    expect((await call("ada", await upload())).status).toBe(204)
  })
})

describe("notes", () => {
  it("lists the newest first, with who wrote each", async () => {
    await call("alan", "POST /notes", { text: "  Call the printer " })
    vi.setSystemTime("2026-11-06T12:01:00Z")
    await call("grace", "POST /notes", { text: "Close October" })

    const notes = (await as("ada", async () => listNotes()))!

    expect(notes.map(({ text, authorName }) => [text, authorName])).toEqual([
      ["Close October", "Grace Hopper"],
      ["Call the printer", "Alan Turing"]
    ])
  })

  it("refuses an empty note, one over 500 characters, and one from nobody", async () => {
    expect((await call("alan", "POST /notes", { text: " " })).status).toBe(400)
    expect((await call("alan", "POST /notes", { text: "a".repeat(500) })).status).toBe(200)
    expect((await call("alan", "POST /notes", { text: "a".repeat(501) })).status).toBe(400)
    expect(await call(null, "POST /notes", { text: "Hi" })).toMatchObject({
      status: 401,
      body: { error: { message: "Sign in to add notes." } }
    })
    expect(await as(null, async () => listNotes())).toBeNull()
  })

  it("doesn't take a fault for being signed out", async () => {
    await call("alan", "POST /notes", { text: "Call the printer" })
    vi.spyOn(identity, "getUsers").mockRejectedValueOnce(new Error("The disk is full."))

    await expect(as("alan", async () => listNotes())).rejects.toThrow("The disk is full.")
  })
})

describe("domains", () => {
  it.each([["grace"], ["alan"], [null]] as const)("aren't for %s to change", async (who) => {
    expect((await call(who, "POST /domains", { kind: "subdomain", label: "acme" })).status).toBe(who ? 403 : 401)
  })
})

describe("who the page is for", () => {
  it("knows each person's part in their organization", async () => {
    const viewer = async (who: Someone) => as(who, async () => getViewer())

    const studio = { id: "org-studio", name: "Better Apps Studio" }
    const bookkeeping = { id: "org-bookkeeping", name: "Hopper Bookkeeping" }
    expect(await viewer("ada")).toEqual({
      id: ids.ada,
      name: "Ada Lovelace",
      organization: studio,
      organizations: [studio],
      isOwner: true,
      role: "Owner"
    })
    expect(await viewer("grace")).toMatchObject({
      organization: studio,
      organizations: [studio, bookkeeping],
      isOwner: false,
      role: "Accountant"
    })
    expect(await viewer(await signInTo("org-bookkeeping", "grace"))).toMatchObject({
      organization: bookkeeping,
      isOwner: true,
      role: "Owner"
    })
    expect(await viewer(await joinStudioAs("Kim"))).toMatchObject({ organization: studio, role: "Member" })
    expect(await viewer(await joinAs("Mary"))).toMatchObject({
      name: "Mary",
      organization: null,
      organizations: [],
      isOwner: false
    })
    expect(await viewer(null)).toBeNull()
  })
})
