import { describe, expect, it, vi } from "vite-plus/test"
import { acmePage, bookAcme, bookGlobex, inv1, invoices, moving, secret, setup, vanishing } from "../test/app.js"
import { attachmentModel, attachments, fileModel, memoryStorage } from "./index.js"

/** A call from a signed-out visitor: a request with no sign-in, rather than trusted server code. */
const signedOut = () => ({ request: new Request("https://app.test") })

const text = (body: string) => ({ name: "notes.txt", contentType: "text/plain", bytes: body })

describe("uploads onto a record", () => {
  it("take the bytes through the server's route, then list and download the file", async () => {
    const { api, as, upload, request, events } = setup()
    const { file, attachment } = await upload("bob", inv1, text("hello"))
    expect(file).toMatchObject({ name: "notes.txt", contentType: "text/plain", size: 5, status: "ready", owner: null })
    expect(attachment).toMatchObject({ id: file.id, position: 0, attachedBy: "bob" })
    const { files: listed } = await api.listFiles({ subjectType: "invoice", subjectIds: ["inv-1", "inv-2"] }, as("cy"))
    expect(listed["inv-1"]?.map((entry) => entry.id)).toEqual([file.id])
    expect(listed["inv-2"]).toEqual([])
    const response = await request(file.url as string, {}, "cy")
    expect(response.status).toBe(200)
    expect(await response.text()).toBe("hello")
    expect(response.headers.get("content-type")).toBe("text/plain")
    expect(response.headers.get("x-content-type-options")).toBe("nosniff")
    expect(response.headers.get("content-security-policy")).toBe("sandbox")
    expect(response.headers.get("cache-control")).toBe("private, no-cache")
    expect(response.headers.get("content-disposition")).toBe(`inline; filename="notes.txt"; filename*=UTF-8''notes.txt`)
    expect(events("file.uploaded")).toHaveLength(1)
    expect(events("attachment.added")[0]?.data).toMatchObject({
      subjectType: "invoice",
      subjectId: "inv-1",
      orgId: "acme"
    })
  })

  it("join the organization their record is in when they finish, after it moved", async () => {
    const { api, as, send } = setup()
    const created = await api.createUpload(
      { ...bookAcme, name: "a.txt", contentType: "text/plain", size: 3 },
      as("solo")
    )
    expect(created.file.orgId).toBe("acme")
    await send(created.upload, "abc")
    moving.set("book-acme", { checks: -1, toOrgId: "globex" })
    try {
      const { file, attachment } = await api.completeUpload({ fileId: created.file.id }, as("solo"))
      expect([file.orgId, attachment?.orgId]).toEqual(["globex", "globex"])
    } finally {
      moving.clear()
    }
  })

  it("finish only for whoever has them, when moveUser hands them over meanwhile", async () => {
    const { app, api, as, send } = setup()
    const created = await api.createUpload(
      { ...bookAcme, name: "a.txt", contentType: "text/plain", size: 3 },
      as("solo")
    )
    await send(created.upload, "abc")
    const batch = app.db.batch.bind(app.db)
    let reached!: () => void
    const atBatch = new Promise<void>((resolve) => (reached = resolve))
    let release!: () => void
    const mayGo = new Promise<void>((resolve) => (release = resolve))
    let calls = 0
    // The finish read the upload before the move, and writes after it.
    app.db.batch = async (operations) => {
      calls += 1
      if (calls === 1) {
        reached()
        await mayGo
      }
      return batch(operations)
    }
    const finishing = api.completeUpload({ fileId: created.file.id }, as("solo"))
    await atBatch
    await api.moveUser({ userId: "solo", toUserId: "bob" })
    release()
    await expect(finishing).rejects.toMatchObject({ code: "NOT_FOUND" })
    app.db.batch = batch
    const { attachment } = await api.completeUpload({ fileId: created.file.id }, as("bob"))
    expect(attachment).toMatchObject({ id: created.file.id, attachedBy: "bob" })
  })

  it("go straight to storage when it signs uploads", async () => {
    const { upload, storage } = setup({}, { signedUploads: true })
    const { file } = await upload("bob", inv1, text("direct"))
    expect(storage.objects.get(`attachments/${file.id}`)?.contentType).toBe("text/plain")
  })

  it("check the type, the size and how many files a record holds", async () => {
    const { api, as, upload } = setup()
    const create = (input: { contentType: string; size: number }) =>
      api.createUpload({ ...inv1, name: "x", ...input }, as("bob"))
    await expect(create({ contentType: "application/zip", size: 3 })).rejects.toMatchObject({ code: "INVALID_INPUT" })
    await expect(create({ contentType: "not a type", size: 3 })).rejects.toMatchObject({ code: "INVALID_INPUT" })
    await expect(create({ contentType: "image/png", size: 1001 })).rejects.toMatchObject({
      code: "PAYLOAD_TOO_LARGE",
      message: "Files here can be up to 1000 bytes."
    })
    for (const index of [1, 2, 3]) {
      await upload("bob", inv1, text(`file ${index}`))
    }
    await expect(upload("bob", inv1, text("one too many"))).rejects.toMatchObject({ code: "LIMIT_EXCEEDED" })
  })

  it("refuse people who can't see the record or can't add files to it", async () => {
    const { api, as } = setup()
    const input = { name: "x.txt", contentType: "text/plain", size: 1 }
    await expect(api.createUpload({ ...inv1, ...input }, signedOut())).rejects.toMatchObject({
      code: "UNAUTHENTICATED"
    })
    await expect(api.createUpload({ ...inv1, ...input }, as("gus"))).rejects.toMatchObject({ code: "NOT_FOUND" })
    await expect(
      api.createUpload({ subjectType: "invoice", subjectId: "inv-locked", ...input }, as("bob"))
    ).rejects.toMatchObject({ code: "FORBIDDEN" })
  })

  it("answer 413 over HTTP for a file that's too large", async () => {
    const { app, identity } = setup()
    const response = await app.handler(
      new Request("https://app.test/api/apps/attachments/files", {
        method: "POST",
        headers: { "content-type": "application/json", ...identity.headers("bob") },
        body: JSON.stringify({ ...inv1, name: "big.png", contentType: "image/png", size: 5000 })
      })
    )
    expect(response.status).toBe(413)
  })
})

describe("the upload route", () => {
  it("refuses a wrong token, type or length, and an expired upload", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    try {
      const { api, as, send, request } = setup({ uploadTtl: 60 })
      const created = await api.createUpload({ ...inv1, name: "a.txt", contentType: "text/plain", size: 3 }, as("bob"))
      const withHeaders = (headers: Record<string, string>) => ({
        ...created.upload,
        headers: { ...created.upload.headers, ...headers }
      })
      expect((await send(withHeaders({ "upload-token": "nope" }), "abc")).status).toBe(404)
      expect((await send({ ...created.upload, headers: { "content-type": "text/plain" } }, "abc")).status).toBe(404)
      expect((await send(withHeaders({ "content-type": "image/png" }), "abc")).status).toBe(400)
      expect((await send(created.upload, "abcd")).status).toBe(413)
      expect((await send(created.upload, "ab")).status).toBe(400)
      // The same address downloads the file, once it's uploaded.
      expect((await request(created.upload.url, { method: "GET" }, "bob")).status).toBe(404)
      vi.setSystemTime(Date.now() + 59_000)
      expect((await send(created.upload, "abc")).status).toBe(204)
      vi.setSystemTime(Date.now() + 1000)
      expect((await send(created.upload, "abc")).status).toBe(404)
    } finally {
      vi.useRealTimers()
    }
  })

  it("counts a body without a length, refusing one longer or shorter than the upload said", async () => {
    const { api, as, request, storage } = setup()
    const created = await api.createUpload({ ...inv1, name: "a.txt", contentType: "text/plain", size: 3 }, as("bob"))
    const chunked = async (...chunks: string[]) =>
      request(created.upload.url, {
        method: "PUT",
        headers: created.upload.headers,
        body: new ReadableStream<Uint8Array>({
          start(controller) {
            for (const chunk of chunks) {
              controller.enqueue(new TextEncoder().encode(chunk))
            }
            controller.close()
          }
        }),
        duplex: "half"
      } as RequestInit)
    expect((await chunked("ab", "cd")).status).toBe(413)
    expect((await chunked("a", "b")).status).toBe(400)
    expect(storage.objects.size).toBe(0)
    expect((await chunked("a", "bc")).status).toBe(204)
    expect(await api.completeUpload({ fileId: created.file.id }, as("bob"))).toMatchObject({ file: { size: 3 } })
  })

  it("keeps finishing honest: nothing sent yet, or bytes that don't match", async () => {
    const { api, as, storage } = setup()
    const created = await api.createUpload({ ...inv1, name: "a.txt", contentType: "text/plain", size: 3 }, as("bob"))
    await expect(api.completeUpload({ fileId: created.file.id }, as("bob"))).rejects.toMatchObject({ code: "CONFLICT" })
    await expect(api.completeUpload({ fileId: created.file.id }, as("cy"))).rejects.toMatchObject({ code: "NOT_FOUND" })
    await storage.put(`attachments/${created.file.id}`, "abcd", { size: 4, contentType: "text/plain" })
    await expect(api.completeUpload({ fileId: created.file.id }, as("bob"))).rejects.toMatchObject({
      code: "INVALID_INPUT"
    })
    expect(storage.objects.size).toBe(0)
  })

  it("checks again that the person can add files when the upload finishes", async () => {
    const { api, as, send, storage, count } = setup()
    invoices.set("inv-closing", { orgId: "acme" })
    try {
      const target = { subjectType: "invoice", subjectId: "inv-closing" } as const
      const created = await api.createUpload(
        { ...target, name: "a.txt", contentType: "text/plain", size: 3 },
        as("bob")
      )
      expect((await send(created.upload, "abc")).status).toBe(204)
      invoices.set("inv-closing", { orgId: "acme", locked: true })
      await expect(api.completeUpload({ fileId: created.file.id }, as("bob"))).rejects.toMatchObject({
        code: "FORBIDDEN"
      })
      expect([await count(attachmentModel), await count(fileModel), storage.objects.size]).toEqual([0, 0, 0])
    } finally {
      invoices.delete("inv-closing")
    }
  })

  it("finishes a file again only for someone who can still see it", async () => {
    const { api, as, upload } = setup()
    invoices.set("inv-closing", { orgId: "acme" })
    try {
      const { file } = await upload("bob", { subjectType: "invoice", subjectId: "inv-closing" })
      invoices.set("inv-closing", { orgId: "globex" })
      await expect(api.completeUpload({ fileId: file.id }, as("bob"))).rejects.toMatchObject({ code: "NOT_FOUND" })
      expect((await api.completeUpload({ fileId: file.id })).file.id).toBe(file.id)
    } finally {
      invoices.delete("inv-closing")
    }
  })

  it("finishes a file once, and again answers the same", async () => {
    const { api, as, upload, events } = setup()
    for (const target of [inv1, { subjectType: "invoice" as const }, { owner: "user" as const }]) {
      const finished = await upload("bob", target)
      expect(await api.completeUpload({ fileId: finished.file.id }, as("bob"))).toEqual(finished)
      expect(finished.attachment === null).toBe(target !== inv1)
    }
    expect(events("file.uploaded")).toHaveLength(3)
    expect(events("attachment.added")).toHaveLength(1)
  })

  it("finishes a file once when it's finished twice at the same time", async () => {
    const { api, as, send, events, count } = setup()
    for (const target of [inv1, { owner: "user" as const }]) {
      const created = await api.createUpload(
        { ...target, name: "a.txt", contentType: "text/plain", size: 3 },
        as("bob")
      )
      await send(created.upload, "abc")
      const finish = async () => api.completeUpload({ fileId: created.file.id }, as("bob"))
      const results = await Promise.all([finish(), finish()])
      expect(results.map((result) => result.file.status)).toEqual(["ready", "ready"])
      expect(results[1]).toEqual(results[0])
    }
    expect(await count(attachmentModel)).toBe(1)
    expect(events("attachment.added")).toHaveLength(1)
    expect(events("file.uploaded")).toHaveLength(2)
  })

  it("returns a file another finish put on its record before this one read the record's files", async () => {
    let race: (() => Promise<unknown>) | null = null
    const { api, as, send, count } = setup({
      subjects: {
        invoice: {
          // Runs inside the finish, after it read the file and before it reads the record's files, so it finds the
          // other finish's attachment and answers with it.
          canUpload: async () => {
            const finish = race
            race = null
            await finish?.()
            return true
          },
          contentTypes: ["text/plain"],
          maxSize: 1000,
          maxFiles: 3
        }
      }
    })
    const created = await api.createUpload({ ...inv1, name: "a.txt", contentType: "text/plain", size: 3 }, as("bob"))
    await send(created.upload, "abc")
    let other: unknown
    race = async () => {
      other = (await api.completeUpload({ fileId: created.file.id }, as("bob"))).attachment
    }
    const result = await api.completeUpload({ fileId: created.file.id }, as("bob"))
    expect(result).toMatchObject({ file: { id: created.file.id, status: "ready" }, attachment: { attachedBy: "bob" } })
    expect(result.attachment?.attachmentId).toBe((other as typeof result.attachment)?.attachmentId)
    expect(await count(attachmentModel)).toBe(1)
  })

  it("returns a file another finish put on its record just before this one wrote", async () => {
    const { app, api, as, send, count, events } = setup()
    const created = await api.createUpload({ ...inv1, name: "a.txt", contentType: "text/plain", size: 3 }, as("bob"))
    await send(created.upload, "abc")
    const batch = app.db.batch.bind(app.db)
    let other: unknown
    let race: (() => Promise<unknown>) | undefined = async () => {
      other = await api.completeUpload({ fileId: created.file.id }, as("bob"))
    }
    // The other finish commits between this one's reads and its write, so this one's write conflicts.
    app.db.batch = async (operations) => {
      const run = race
      race = undefined
      await run?.()
      return batch(operations)
    }
    const result = await api.completeUpload({ fileId: created.file.id }, as("bob"))
    expect(result).toMatchObject({ file: { status: "ready" }, attachment: { id: created.file.id } })
    expect(result).toEqual(other)
    expect(await count(attachmentModel)).toBe(1)
    expect(events("attachment.added")).toHaveLength(1)
    expect(events("file.uploaded")).toHaveLength(1)
  })

  it("leaves a file a finish put on its record while it was being deleted, for taking off its record", async () => {
    const { app, api, as, send, count, events } = setup()
    const created = await api.createUpload({ ...inv1, name: "a.txt", contentType: "text/plain", size: 3 }, as("bob"))
    await send(created.upload, "abc")
    const update = app.db.update.bind(app.db)
    let race: (() => Promise<unknown>) | undefined = async () =>
      api.completeUpload({ fileId: created.file.id }, as("bob"))
    // The finish commits after the delete read the file as pending, and before the delete wrote.
    app.db.update = async (input) => {
      const run = race
      race = undefined
      await run?.()
      return update(input)
    }
    await expect(api.deleteFile({ fileId: created.file.id }, as("bob"))).rejects.toMatchObject({ code: "CONFLICT" })
    app.db.update = update
    expect(await api.getFile({ fileId: created.file.id }, as("bob"))).toMatchObject({ file: { status: "ready" } })
    expect(await count(attachmentModel)).toBe(1)
    await api.detach({ ...inv1, fileId: created.file.id }, as("bob"))
    expect(await count(attachmentModel)).toBe(0)
    expect(events("attachment.removed")).toHaveLength(1)
  })

  it("deletes a pending file before a finish under way can make it ready", async () => {
    const { app, api, as, send, count, events } = setup()
    const created = await api.createUpload({ ...inv1, name: "a.txt", contentType: "text/plain", size: 3 }, as("bob"))
    await send(created.upload, "abc")
    const batch = app.db.batch.bind(app.db)
    let race: (() => Promise<unknown>) | undefined = async () => api.deleteFile({ fileId: created.file.id }, as("bob"))
    // The delete takes the file between the finish's reads and its write.
    app.db.batch = async (operations) => {
      const run = race
      race = undefined
      await run?.()
      return batch(operations)
    }
    await expect(api.completeUpload({ fileId: created.file.id }, as("bob"))).rejects.toMatchObject({
      code: "NOT_FOUND"
    })
    // The finish's attachment went in with its batch and came back off, as for any finish that lost its file.
    expect(await count(attachmentModel)).toBe(0)
    expect(events("attachment.removed").map((event) => (event.data as { reason: string }).reason)).toEqual([
      "withdrawn"
    ])
    expect(events("file.uploaded")).toHaveLength(0)
  })
})

describe("downloads", () => {
  it("serve parts, answer 304 and 416, and leave HEAD without a body", async () => {
    const { upload, request } = setup()
    const { file } = await upload("bob", inv1, text("0123456789"))
    const url = file.url as string
    const part = await request(url, { headers: { range: "bytes=2-4" } }, "bob")
    expect(part.status).toBe(206)
    expect(part.headers.get("content-range")).toBe("bytes 2-4/10")
    expect(await part.text()).toBe("234")
    expect(await (await request(url, { headers: { range: "bytes=-3" } }, "bob")).text()).toBe("789")
    expect(await (await request(url, { headers: { range: "bytes=7-" } }, "bob")).text()).toBe("789")
    const past = await request(url, { headers: { range: "bytes=20-" } }, "bob")
    expect(past.status).toBe(416)
    expect(past.headers.get("content-range")).toBe("bytes */10")
    expect(await (await request(url, { headers: { range: "bytes=1-2,4-5" } }, "bob")).text()).toBe("0123456789")
    const etag = (await request(url, {}, "bob")).headers.get("etag") as string
    expect((await request(url, { headers: { "if-none-match": etag } }, "bob")).status).toBe(304)
    const head = await request(url, { method: "HEAD" }, "bob")
    expect(head.status).toBe(200)
    expect(head.headers.get("content-length")).toBe("10")
  })

  it("answer 404 to people who can't see the record, and 401 to signed-out visitors", async () => {
    const { upload, request } = setup()
    const { file } = await upload("bob", inv1)
    expect((await request(file.url as string, {}, "gus")).status).toBe(404)
    expect((await request(file.url as string)).status).toBe(401)
    expect((await request("/api/apps/attachments/files/missing/content")).status).toBe(404)
    expect((await request(file.url as string, {}, "ada")).status).toBe(200)
  })

  it("serve files on public records to anyone", async () => {
    const { upload, request } = setup()
    const { file } = await upload("solo", { subjectType: "page", subjectId: "home" }, text("public"))
    expect(await (await request(file.url as string)).text()).toBe("public")
  })

  it("count access the request carries, such as a share link, for reads but not for writes", async () => {
    const { upload, request, api, as } = setup()
    const { file } = await upload("bob", inv1)
    const shared = { headers: { "x-share": "inv-1" } }
    expect((await request(file.url as string)).status).toBe(401)
    expect((await request(file.url as string, shared, "gus")).status).toBe(200)
    expect(await (await request(file.url as string, shared)).text()).toBe("hello")
    const asGus = { ...as("gus"), request: new Request("https://app.test", shared) }
    expect(await api.getFile({ fileId: file.id }, asGus)).toMatchObject({ file: { id: file.id } })
    await expect(api.detach({ ...inv1, fileId: file.id }, asGus)).rejects.toMatchObject({ code: "NOT_FOUND" })
  })

  it("keep whose a file is from visitors, and from people whom only a share lets in", async () => {
    const { upload, api, as } = setup()
    const page = { subjectType: "page", subjectId: "home" } as const
    const onPage = (await upload("solo", page)).file
    const onInvoice = (await upload("bob", inv1)).file
    const shared = { ...as("gus"), request: new Request("https://app.test", { headers: { "x-share": "inv-1" } }) }
    const nobody = { owner: null, createdBy: null }
    const listOf = async (subject: typeof inv1 | typeof page, by: Parameters<typeof api.getFile>[1]) =>
      (await api.listFiles({ subjectType: subject.subjectType, subjectIds: [subject.subjectId] }, by)).files
    expect((await api.getFile({ fileId: onPage.id }, { actor: null })).file).toMatchObject(nobody)
    expect((await api.getFile({ fileId: onInvoice.id }, shared)).file).toMatchObject(nobody)
    expect((await api.getFile({ fileId: onInvoice.id }, as("ada"))).file).toMatchObject({ createdBy: "bob" })
    expect(await listOf(page, { actor: null })).toMatchObject({ home: [{ ...nobody, attachedBy: null }] })
    expect(await listOf(inv1, shared)).toMatchObject({ "inv-1": [{ ...nobody, attachedBy: null }] })
    expect(await listOf(inv1, as("ada"))).toMatchObject({ "inv-1": [{ createdBy: "bob", attachedBy: "bob" }] })
  })

  it("work without sign-in through a signed URL until it expires", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2030-01-01T00:00:20Z") })
    try {
      const { upload, request } = setup({ secret, downloadTtl: 60 })
      const { file } = await upload("bob", inv1)
      const url = file.url as string
      expect(url).toMatch(/\?expires=\d+&token=/)
      // A whole minute from now, then on to the next minute boundary.
      expect(file.urlExpiresAt).toEqual(new Date("2030-01-01T00:02:00Z"))
      const response = await request(url)
      expect(response.status).toBe(200)
      expect(response.headers.get("cache-control")).toBe("private, max-age=100")
      for (const token of ["forged", "a"]) {
        const wrong = url.replace(/token=.+$/, `token=${token}`)
        expect([(await request(wrong)).status, (await request(wrong, {}, "cy")).status]).toEqual([401, 200])
      }
      vi.setSystemTime(new Date("2030-01-01T00:01:59Z"))
      expect((await request(url)).status).toBe(200)
      vi.setSystemTime(new Date("2030-01-01T00:02:00Z"))
      expect((await request(url)).status).toBe(401)
      // Past its expiry, the URL still works for someone signed in who can see the file, without being kept as signed.
      const late = await request(url, {}, "cy")
      expect([late.status, late.headers.get("cache-control")]).toEqual([200, "private, no-cache"])
      expect((await request(url, {}, "gus")).status).toBe(404)
    } finally {
      vi.useRealTimers()
    }
  })

  it("download files that could run script, and any file asked for as a download", async () => {
    const { upload, request } = setup()
    const { file } = await upload("bob", inv1, { name: "logo.svg", contentType: "image/svg+xml", bytes: "<svg/>" })
    expect((await request(file.url as string, {}, "bob")).headers.get("content-disposition")).toMatch(/^attachment;/)
    const { file: pdf } = await upload("bob", inv1, { name: "a.pdf", contentType: "application/pdf", bytes: "%PDF" })
    const response = await request(`${pdf.url}?download=true`, {}, "bob")
    expect(response.headers.get("content-disposition")).toMatch(/^attachment;/)
    expect(response.headers.get("content-security-policy")).toBeNull()
  })

  it("serve only the bytes confirmed when the upload finished", async () => {
    const { upload, request, storage } = setup({
      previews: { transform: () => new Response("preview", { headers: { "content-type": "image/webp" } }) }
    })
    const { file } = await upload("bob", inv1, { name: "a.png", contentType: "image/png", bytes: "png" })
    // A signed upload address still open takes bytes again, and can't be revoked.
    await storage.put(`attachments/${file.id}`, "PNG", { size: 3, contentType: "image/png" })
    const url = file.url as string
    for (const [path, init] of [
      [url, {}],
      [url, { method: "HEAD" }],
      [url, { headers: { range: "bytes=0-1" } }],
      [`${url}?width=100`, {}],
      [`${url}?width=100`, { method: "HEAD" }]
    ] as const) {
      expect((await request(path, init, "bob")).status).toBe(409)
    }
  })

  it("answer 304 for a preview without reading storage, and HEAD without making one", async () => {
    let made = 0
    const { upload, request, storage } = setup({
      previews: {
        widths: [100],
        transform: () => {
          made += 1
          return new Response("preview", { headers: { "content-type": "image/webp" } })
        }
      }
    })
    const { file } = await upload("bob", inv1, { name: "a.png", contentType: "image/png", bytes: "png" })
    const url = `${file.url}?width=100`
    const head = await request(url, { method: "HEAD" }, "bob")
    expect([head.status, head.headers.get("content-type"), made]).toEqual([200, null, 0])
    const etag = (await request(url, {}, "bob")).headers.get("etag") as string
    await storage.delete([`attachments/${file.id}`])
    expect((await request(url, { headers: { "if-none-match": etag } }, "bob")).status).toBe(304)
    expect(made).toBe(1)
  })

  it("make previews at the next width up with the app's transform", async () => {
    const widths: number[] = []
    const { upload, request } = setup({
      previews: {
        widths: [100, 400],
        transform: async ({ width, object }) => {
          widths.push(width)
          return new Response(`${width}:${await new Response(object.body).text()}`, {
            headers: { "content-type": "image/webp" }
          })
        }
      }
    })
    const { file } = await upload("bob", inv1, { name: "a.png", contentType: "image/png", bytes: "png" })
    const response = await request(`${file.url}?width=150`, {}, "bob")
    expect(await response.text()).toBe("400:png")
    expect(response.headers.get("content-type")).toBe("image/webp")
    expect(response.headers.get("etag")).toMatch(/-w400"$/)
    expect(await (await request(`${file.url}?width=9000`, {}, "bob")).text()).toBe("400:png")
    expect(widths).toEqual([400, 400])
    expect(await (await request(file.url as string, {}, "bob")).text()).toBe("png")
  })
})

describe("drafts", () => {
  const draft = { subjectType: "invoice", name: "a.txt", contentType: "text/plain", size: 3 } as const

  it("upload before their record exists and attach to it once it does", async () => {
    const { api, as, upload, events } = setup()
    const { file } = await upload("bob", { subjectType: "invoice" })
    expect(file.expiresAt).not.toBeNull()
    expect((await api.listFiles({ subjectType: "invoice", subjectIds: ["inv-2"] }, as("bob"))).files["inv-2"]).toEqual(
      []
    )
    await expect(
      api.attach({ subjectType: "invoice", subjectId: "inv-2", fileIds: [file.id] }, as("cy"))
    ).rejects.toMatchObject({ code: "NOT_FOUND" })
    const { files } = await api.attach({ subjectType: "invoice", subjectId: "inv-2", fileIds: [file.id] }, as("bob"))
    expect(files[0]).toMatchObject({ id: file.id, expiresAt: null })
    expect(events("attachment.added")).toHaveLength(1)
    const again = await api.attach({ subjectType: "invoice", subjectId: "inv-2", fileIds: [file.id] }, as("bob"))
    expect(again.files).toEqual(files)
    expect(events("attachment.added")).toHaveLength(1)
    await expect(api.attach({ ...inv1, fileIds: [file.id] }, as("bob"))).rejects.toMatchObject({
      code: "INVALID_INPUT"
    })
  })

  it("go on a record in another organization from someone outside any, and join it", async () => {
    const { api, as, upload, events } = setup()
    const { file } = await upload("solo", { subjectType: "booking" })
    expect(file.orgId).toBeNull()
    const { files } = await api.attach({ ...bookAcme, fileIds: [file.id] }, as("solo"))
    expect(files[0]).toMatchObject({ id: file.id, orgId: "acme", owner: null, expiresAt: null })
    expect(await api.getFile({ fileId: file.id }, as("solo"))).toMatchObject({
      file: { orgId: "acme", expiresAt: null }
    })
    expect(events("attachment.added")[0]?.data).toMatchObject({ orgId: "acme", file: { orgId: "acme" } })
    const { files: listed } = await api.listFiles({ subjectType: "booking", subjectIds: ["book-acme"] }, as("bob"))
    expect(listed["book-acme"]?.map((entry) => entry.id)).toEqual([file.id])
    // The booking keeps it now: it can't go on another record, and its uploader's removal leaves it.
    await expect(api.attach({ ...bookGlobex, fileIds: [file.id] }, as("solo"))).rejects.toMatchObject({
      code: "INVALID_INPUT"
    })
    expect(await api.removeUser({ userId: "solo" })).toEqual({ removed: 0, done: true })
    expect((await api.getFile({ fileId: file.id }, as("bob"))).file.id).toBe(file.id)
  })

  it("go on a record in another organization from their uploader's, but never from anyone else", async () => {
    const { api, as, upload } = setup()
    const { file } = await upload("gus", { subjectType: "booking" })
    expect(file.orgId).toBeNull()
    await expect(api.attach({ ...bookAcme, fileIds: [file.id] }, as("bob"))).rejects.toMatchObject({
      code: "NOT_FOUND"
    })
    const { files } = await api.attach({ ...bookAcme, fileIds: [file.id] }, as("gus"))
    expect(files[0]).toMatchObject({ id: file.id, orgId: "acme" })
  })

  it("still need the target to take files, and to allow their type and size", async () => {
    const { api, as, upload } = setup()
    const draft = await upload("solo", { subjectType: "booking" })
    await expect(
      api.attach({ subjectType: "booking", subjectId: "book-closed", fileIds: [draft.file.id] }, as("solo"))
    ).rejects.toMatchObject({ code: "FORBIDDEN" })
    // Bookings take any type, invoices don't, so the invoice's limits apply when the draft goes there.
    const zip = await upload("bob", { subjectType: "booking" }, { name: "a.zip", contentType: "application/zip" })
    await expect(api.attach({ ...inv1, fileIds: [zip.file.id] }, as("bob"))).rejects.toMatchObject({
      code: "INVALID_INPUT"
    })
  })

  it("go on a record outside any organization, and go with it", async () => {
    const about = { subjectType: "page", subjectId: "about" } as const
    const { api, as, upload } = setup()
    const { file } = await upload("bob", { subjectType: "page" })
    const { files } = await api.attach({ ...about, fileIds: [file.id] }, as("bob"))
    expect(files[0]).toMatchObject({ id: file.id, orgId: null })
    const { files: listed } = await api.listFiles({ subjectType: "page", subjectIds: ["about"] }, signedOut())
    expect(listed.about?.map((entry) => entry.id)).toEqual([file.id])
    expect(await api.removeSubject(about)).toEqual({ removed: 1, done: true })
    await expect(api.getFile({ fileId: file.id }, as("bob"))).rejects.toMatchObject({ code: "NOT_FOUND" })
  })

  it("come back off a record that moved to another organization while they were attached", async () => {
    const { api, as, upload, count, events } = setup()
    const { file } = await upload("solo", { subjectType: "booking" })
    moving.set("book-acme", { checks: 1, toOrgId: "globex" })
    try {
      await expect(api.attach({ ...bookAcme, fileIds: [file.id] }, as("solo"))).rejects.toMatchObject({
        code: "NOT_FOUND"
      })
    } finally {
      moving.clear()
    }
    expect([await count(fileModel), await count(attachmentModel)]).toEqual([0, 0])
    expect(events("attachment.removed")[0]?.data).toMatchObject({ orgId: "acme", reason: "withdrawn" })
  })

  it("join the organization of the record that wins when records in two race for one", async () => {
    const { api, as, upload, count } = setup()
    const { file } = await upload("solo", { subjectType: "booking" })
    const results = await Promise.allSettled([
      api.attach({ ...bookAcme, fileIds: [file.id] }, as("solo")),
      api.attach({ ...bookGlobex, fileIds: [file.id] }, as("solo"))
    ])
    const won = results.findIndex((result) => result.status === "fulfilled")
    expect(results.map((result) => result.status).sort()).toEqual(["fulfilled", "rejected"])
    expect([await count(fileModel), await count(attachmentModel)]).toEqual([1, 1])
    const { files: listed } = await api.listFiles(
      { subjectType: "booking", subjectIds: ["book-acme", "book-globex"] },
      as("solo")
    )
    const winner = won === 0 ? "acme" : "globex"
    expect(listed[`book-${winner}`]?.map((entry) => entry.id)).toEqual([file.id])
    expect(await api.getFile({ fileId: file.id }, as("solo"))).toMatchObject({ file: { orgId: winner } })
  })

  it("go on records from trusted server code for the person it names, and only theirs", async () => {
    const { api, upload, events } = setup()
    const solo = { author: { type: "user", userId: "solo" } } as const
    const draft = await upload("solo", { subjectType: "booking" })
    const own = await upload("solo", { owner: "user" })
    await expect(
      api.attach({ ...bookAcme, fileIds: [draft.file.id] }, { author: { type: "user", userId: "bob" } })
    ).rejects.toMatchObject({ code: "NOT_FOUND" })
    // Server code skips the record's checks, so it attaches to a booking that takes no more files from people.
    const closed = { subjectType: "booking", subjectId: "book-closed" } as const
    const { files } = await api.attach({ ...closed, fileIds: [draft.file.id, own.file.id] }, solo)
    expect(files.map((file) => [file.id, file.orgId, file.attachedBy])).toEqual([
      [draft.file.id, "acme", "solo"],
      [own.file.id, null, "solo"]
    ])
    expect(
      events("attachment.added").map((event) => (event.data as { file: { subjectType: string } }).file.subjectType)
    ).toEqual(["booking", null])
    // Acme's files, and an Acme member's own, aren't Solo's, even on a booking in Acme.
    for (const other of [await upload("bob", {}), await upload("bob", { owner: "user" })]) {
      expect(other.file.orgId).toBe("acme")
      await expect(api.attach({ ...bookAcme, fileIds: [other.file.id] }, solo)).rejects.toMatchObject({
        code: "NOT_FOUND"
      })
    }
  })

  it("stay on a locked record, even from the person who attached them, until a moderator takes them off", async () => {
    const { api, as, upload } = setup()
    const locked = { subjectType: "invoice", subjectId: "inv-locked" } as const
    const draft = await upload("bob", { subjectType: "invoice" })
    // Server code puts it there for Bob, as a booking's required documents are, after which the record locks.
    await api.attach({ ...locked, fileIds: [draft.file.id] }, { author: { type: "user", userId: "bob" } })
    await expect(api.detach({ ...locked, fileId: draft.file.id }, as("bob"))).rejects.toMatchObject({
      code: "FORBIDDEN",
      message: "You can't remove files here."
    })
    await api.detach({ ...locked, fileId: draft.file.id }, as("ada"))
  })

  it("go on records from trusted server code acting for no one, credited to no one", async () => {
    const { api, as, upload } = setup()
    const draft = await upload("solo", { subjectType: "booking" })
    const { files } = await api.attach({ ...bookAcme, fileIds: [draft.file.id] })
    expect(files[0]).toMatchObject({ id: draft.file.id, orgId: "acme", attachedBy: null })
    // Only a moderator takes it off, not its uploader.
    await expect(api.detach({ ...bookAcme, fileId: draft.file.id }, as("solo"))).rejects.toMatchObject({
      code: "FORBIDDEN"
    })
    const own = await upload("solo", { owner: "user" })
    await expect(api.attach({ ...bookAcme, fileIds: [own.file.id] })).rejects.toMatchObject({ code: "INVALID_INPUT" })
    const ours = await upload("bob", {})
    await expect(api.attach({ ...bookGlobex, fileIds: [ours.file.id] })).rejects.toMatchObject({
      code: "INVALID_INPUT"
    })
    expect((await api.attach({ ...inv1, fileIds: [ours.file.id] })).files.map((file) => file.id)).toEqual([
      ours.file.id
    ])
    await expect(
      api.attach({ ...bookAcme, fileIds: [(await upload("bob", { owner: "user" })).file.id] }, signedOut())
    ).rejects.toMatchObject({ code: "UNAUTHENTICATED" })
  })

  it("take the record's subject type when they go on a record of another", async () => {
    const { api, as, upload, events } = setup()
    const { file } = await upload("bob", { subjectType: "booking" })
    await api.attach({ ...inv1, fileIds: [file.id] }, as("bob"))
    expect(events("attachment.added")[0]?.data).toMatchObject({ file: { subjectType: "invoice" } })
  })

  it("fail to attach once moveUser handed them to another user meanwhile", async () => {
    const { app, api, as, upload } = setup()
    const { file } = await upload("solo", { subjectType: "booking" })
    const batch = app.db.batch.bind(app.db)
    let reached!: () => void
    const atBatch = new Promise<void>((resolve) => (reached = resolve))
    let release!: () => void
    const mayGo = new Promise<void>((resolve) => (release = resolve))
    let calls = 0
    // The attach read the draft before the move, and writes after it.
    app.db.batch = async (operations) => {
      calls += 1
      if (calls === 1) {
        reached()
        await mayGo
      }
      return batch(operations)
    }
    const attaching = api.attach({ ...bookAcme, fileIds: [file.id] }, as("solo"))
    await atBatch
    expect(await api.moveUser({ userId: "solo", toUserId: "bob" })).toEqual({ files: 1, attachments: 0 })
    release()
    await expect(attaching).rejects.toMatchObject({ code: "CONFLICT" })
    app.db.batch = batch
    expect((await api.attach({ ...bookAcme, fileIds: [file.id] }, as("bob"))).files.map((entry) => entry.id)).toEqual([
      file.id
    ])
  })

  it("stay on the record that wins when two records race for one", async () => {
    const { api, as, upload, events, count } = setup()
    const { file } = await upload("bob", { subjectType: "invoice" })
    const results = await Promise.allSettled([
      api.attach({ ...inv1, fileIds: [file.id] }, as("bob")),
      api.attach({ subjectType: "invoice", subjectId: "inv-2", fileIds: [file.id] }, as("bob"))
    ])
    expect(results.map((result) => result.status).sort()).toEqual(["fulfilled", "rejected"])
    expect(results.find((result) => result.status === "rejected")).toMatchObject({ reason: { code: "CONFLICT" } })
    expect([await count(fileModel), await count(attachmentModel)]).toEqual([1, 1])
    expect(await api.getFile({ fileId: file.id }, as("bob"))).toMatchObject({
      file: { status: "ready", expiresAt: null }
    })
    expect(events("file.deleted")).toEqual([])
  })

  it("are capped for each person, with uploads under way and deleted ones still open", async () => {
    const { api, as, upload } = setup({ maxDrafts: 2 })
    const kept = await upload("bob", { subjectType: "invoice" })
    const pending = await api.createUpload(draft, as("bob"))
    await expect(api.createUpload(draft, as("bob"))).rejects.toMatchObject({ code: "LIMIT_EXCEEDED" })
    await api.createUpload(draft, as("cy"))
    // A deleted upload's address still takes bytes until it closes, so it counts until then.
    await api.deleteFile({ fileId: pending.file.id }, as("bob"))
    await expect(api.createUpload(draft, as("bob"))).rejects.toMatchObject({ code: "LIMIT_EXCEEDED" })
    // Files a record keeps don't count once they're attached.
    await api.attach({ ...inv1, fileIds: [kept.file.id] }, as("bob"))
    await upload("bob", inv1)
    await api.createUpload(draft, as("bob"))
    await expect(api.createUpload(draft, as("bob"))).rejects.toMatchObject({ code: "LIMIT_EXCEEDED" })
    vi.useFakeTimers({ toFake: ["Date"] })
    try {
      vi.setSystemTime(Date.now() + 16 * 60_000)
      await expect(api.createUpload(draft, as("bob"))).resolves.toBeDefined()
    } finally {
      vi.useRealTimers()
    }
  })

  it("can't be finished once they expire, so finishing late can't pass the cap", async () => {
    const { api, as, send, count } = setup({ maxDrafts: 2 })
    const late = await api.createUpload(draft, as("bob"))
    const onRecord = await api.createUpload({ ...inv1, name: "b.txt", contentType: "text/plain", size: 3 }, as("bob"))
    expect((await send(late.upload, "abc")).status).toBe(204)
    expect((await send(onRecord.upload, "abc")).status).toBe(204)
    vi.useFakeTimers({ toFake: ["Date"] })
    try {
      vi.setSystemTime(Date.now() + 16 * 60_000)
      const next = await api.createUpload(draft, as("bob"))
      for (const fileId of [late.file.id, onRecord.file.id]) {
        await expect(api.completeUpload({ fileId }, as("bob"))).rejects.toMatchObject({
          code: "NOT_FOUND",
          message: "That upload doesn't exist, or it expired."
        })
      }
      expect((await send(next.upload, "abc")).status).toBe(204)
      expect((await api.completeUpload({ fileId: next.file.id }, as("bob"))).file.status).toBe("ready")
      expect(await count(attachmentModel)).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it("keep the cap when uploads start at the same time", async () => {
    // Holds each upload at `canUpload` until all six have started, so they race for the last places.
    let release: (() => void) | undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let waiting = 0
    const canUpload = async () => {
      waiting += 1
      if (waiting === 6) {
        release?.()
      }
      await gate
      return true
    }
    const { api, as, count } = setup({ maxDrafts: 2, subjects: { invoice: { canUpload } } })
    const input = { ...inv1, name: "a.txt", contentType: "text/plain", size: 3 }
    const results = await Promise.allSettled(Array.from({ length: 6 }, async () => api.createUpload(input, as("bob"))))
    const started = results.filter((result) => result.status === "fulfilled").length
    expect(started).toBeLessThanOrEqual(2)
    expect(await count(fileModel)).toBe(started)
    for (const result of results.filter((each) => each.status === "rejected")) {
      expect(result).toMatchObject({ reason: { code: "LIMIT_EXCEEDED" } })
    }
  })

  it("are seen only by their uploader until they're attached", async () => {
    const { api, as, upload } = setup()
    const { file } = await upload("bob", { subjectType: "invoice" })
    expect((await api.getFile({ fileId: file.id }, as("bob"))).file.id).toBe(file.id)
    await expect(api.getFile({ fileId: file.id }, as("cy"))).rejects.toMatchObject({ code: "NOT_FOUND" })
  })

  it("expire, and the sweep removes them with uploads that never finished", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    try {
      const { api, as, upload, storage, count, events } = setup({ draftTtl: 60, uploadTtl: 60 })
      const { file } = await upload("bob", { subjectType: "invoice" })
      await api.createUpload({ ...inv1, name: "a.txt", contentType: "text/plain", size: 3 }, as("bob"))
      const kept = await upload("bob", inv1)
      vi.setSystemTime(Date.now() + 61_000)
      await expect(api.attach({ ...inv1, fileIds: [file.id] }, as("bob"))).rejects.toMatchObject({ code: "CONFLICT" })
      // An attach that read a draft before it expired may still be under way, so the sweep waits an hour.
      expect(await api.sweep()).toEqual({ removed: 0, done: true })
      vi.setSystemTime(Date.now() + 60 * 60_000)
      expect(await api.sweep()).toEqual({ removed: 2, done: true })
      expect(await count(fileModel)).toBe(1)
      expect([...storage.objects.keys()]).toEqual([`attachments/${kept.file.id}`])
      expect(events("file.deleted").map((event) => (event.data as { reason: string }).reason)).toEqual(["expired"])
      expect(await api.sweep()).toEqual({ removed: 0, done: true })
    } finally {
      vi.useRealTimers()
    }
  })

  it("are reported once whichever step a sweep stops at, and the next sweep finishes", async () => {
    const days = 3 * 24 * 60 * 60_000
    /** An expired draft, an upload never finished, and a deleted file, with every call counted from `start`. */
    const fixture = async () => {
      const test = setup()
      const { app, api, as, upload, send, storage } = test
      const draft = (await upload("bob", { subjectType: "invoice" })).file.id
      const created = await api.createUpload(
        { subjectType: "invoice", name: "a.txt", contentType: "text/plain", size: 3 },
        as("bob")
      )
      await send(created.upload, "abc")
      const deleted = (await upload("bob", { subjectType: "invoice" })).file.id
      await api.deleteFile({ fileId: deleted }, as("bob"))
      let calls = 0
      let stopAt = Number.POSITIVE_INFINITY
      const counted =
        <Args extends unknown[], Result>(call: (...args: Args) => Promise<Result>) =>
        async (...args: Args): Promise<Result> => {
          calls += 1
          if (calls >= stopAt) {
            throw new Error("The run stopped.")
          }
          return call(...args)
        }
      const db = app.db as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>
      for (const key of ["findOne", "findMany", "count", "create", "createMany", "updateMany", "deleteMany", "batch"]) {
        db[key] = counted((db[key] as (...args: unknown[]) => Promise<unknown>).bind(app.db))
      }
      storage.delete = counted(storage.delete.bind(storage))
      const start = (at = Number.POSITIVE_INFINITY) => {
        calls = 0
        stopAt = at
        return () => calls
      }
      return { ...test, draft, deleted, start }
    }
    vi.useFakeTimers({ toFake: ["Date"] })
    try {
      const clean = await fixture()
      vi.setSystemTime(Date.now() + days)
      const steps = clean.start()
      await clean.api.sweep()
      const count = steps()
      expect(count).toBeGreaterThanOrEqual(5)
      for (let step = 1; step <= count; step += 1) {
        vi.useRealTimers()
        vi.useFakeTimers({ toFake: ["Date"] })
        const { app, api, storage, events, draft, deleted, start } = await fixture()
        vi.setSystemTime(Date.now() + days)
        start(step)
        await api.sweep().catch(() => undefined)
        start()
        await app.deliverEvents()
        expect(await api.sweep()).toMatchObject({ done: true })
        await app.deliverEvents()
        // Delivery is at least once, so events count once per id.
        const reported = new Map(
          events("file.deleted").map((event) => [event.id, event.data as { file: { id: string } }])
        )
        expect([...reported.values()].map((data) => data.file.id).sort(), `stopped at step ${step}`).toEqual(
          [draft, deleted].sort()
        )
        expect(storage.objects.size).toBe(0)
        expect(await app.db.count({ model: fileModel })).toBe(0)
      }
    } finally {
      vi.useRealTimers()
    }
  })

  it("aren't reported by the sweep while an attach that found them in time is under way", async () => {
    const { app, api, as, upload, storage, events } = setup({ draftTtl: 60 })
    const { file } = await upload("bob", { subjectType: "invoice" })
    const uploaded = Date.now()
    const batch = app.db.batch.bind(app.db)
    let order = 0
    let reached!: () => void
    const atBatch = new Promise<void>((resolve) => (reached = resolve))
    let attachGo!: () => void
    const attachMayGo = new Promise<void>((resolve) => (attachGo = resolve))
    let sweepGo!: () => void
    const sweepMayGo = new Promise<void>((resolve) => (sweepGo = resolve))
    // The attach writes after the sweep read the draft, and the sweep writes after the attach.
    app.db.batch = async (operations) => {
      order += 1
      if (order === 1) {
        reached()
        await attachMayGo
        const results = await batch(operations)
        sweepGo()
        return results
      }
      if (order === 2) {
        attachGo()
        await sweepMayGo
      }
      return batch(operations)
    }
    vi.useFakeTimers({ toFake: ["Date"] })
    try {
      vi.setSystemTime(uploaded + 59_000)
      const attaching = api.attach({ ...inv1, fileIds: [file.id] }, as("bob"))
      await atBatch
      vi.setSystemTime(uploaded + 61_000)
      expect(await api.sweep()).toEqual({ removed: 0, done: true })
      attachGo()
      expect((await attaching).files.map((attached) => attached.id)).toEqual([file.id])
    } finally {
      vi.useRealTimers()
    }
    expect(events("file.deleted")).toHaveLength(0)
    expect(storage.objects.size).toBe(1)
  })

  it("are reported once when their owner deletes one just before the sweep marks it", async () => {
    const { app, api, as, upload, storage, events } = setup()
    const { file } = await upload("bob", { subjectType: "invoice" })
    const batch = app.db.batch.bind(app.db)
    let first: (() => Promise<unknown>) | undefined = async () => api.deleteFile({ fileId: file.id }, as("bob"))
    app.db.batch = async (operations) => {
      const run = first
      first = undefined
      await run?.()
      return batch(operations)
    }
    vi.useFakeTimers({ toFake: ["Date"] })
    try {
      vi.setSystemTime(Date.now() + 3 * 24 * 60 * 60_000)
      // The sweep's batch fails with its event, and reading again finds the file gone.
      expect(await api.sweep()).toEqual({ removed: 0, done: true })
    } finally {
      vi.useRealTimers()
    }
    expect(events("file.deleted").map((event) => (event.data as { reason: string }).reason)).toEqual(["deleted"])
    expect(storage.objects.size).toBe(0)
  })

  it("are reported once when the sweep marks one just before its owner deletes it", async () => {
    const { app, api, as, upload, storage, events } = setup()
    const { file } = await upload("bob", { subjectType: "invoice" })
    const batch = app.db.batch.bind(app.db)
    let first: (() => Promise<unknown>) | undefined = async () => api.sweep()
    app.db.batch = async (operations) => {
      const run = first
      first = undefined
      await run?.()
      return batch(operations)
    }
    vi.useFakeTimers({ toFake: ["Date"] })
    try {
      vi.setSystemTime(Date.now() + 3 * 24 * 60 * 60_000)
      await expect(api.deleteFile({ fileId: file.id }, as("bob"))).rejects.toMatchObject({ code: "NOT_FOUND" })
    } finally {
      vi.useRealTimers()
    }
    expect(events("file.deleted").map((event) => (event.data as { reason: string }).reason)).toEqual(["expired"])
    expect(storage.objects.size).toBe(0)
  })

  it("can be cancelled by their uploader", async () => {
    const { api, as, upload, storage } = setup()
    const { file } = await upload("bob", { subjectType: "invoice" })
    await expect(api.deleteFile({ fileId: file.id }, as("cy"))).rejects.toMatchObject({ code: "NOT_FOUND" })
    await api.deleteFile({ fileId: file.id }, as("bob"))
    expect(storage.objects.size).toBe(0)
    await expect(api.deleteFile({ fileId: file.id }, as("bob"))).rejects.toMatchObject({ code: "NOT_FOUND" })
  })
})

describe("deleted files", () => {
  it("keep their row until their upload address closed, then the sweep deletes late bytes too", async () => {
    const { app, api, as, send, storage } = setup({}, { signedUploads: true })
    const rows = async () => app.db.count({ model: fileModel })
    const created = await api.createUpload({ ...inv1, name: "a.txt", contentType: "text/plain", size: 3 }, as("bob"))
    await api.deleteFile({ fileId: created.file.id }, as("bob"))
    // The signed address can't be revoked, so bytes still arrive.
    expect((await send(created.upload, "abc")).status).toBe(200)
    await expect(api.completeUpload({ fileId: created.file.id }, as("bob"))).rejects.toMatchObject({
      code: "NOT_FOUND"
    })
    expect(await api.sweep()).toEqual({ removed: 0, done: true })
    expect([await rows(), storage.objects.size]).toEqual([1, 1])
    vi.useFakeTimers({ toFake: ["Date"] })
    try {
      vi.setSystemTime(Date.now() + 2 * 60 * 60_000)
      expect(await api.sweep()).toEqual({ removed: 1, done: true })
    } finally {
      vi.useRealTimers()
    }
    expect([await rows(), storage.objects.size]).toEqual([0, 0])
  })
})

describe("taking files off and reordering", () => {
  it("lets the person who attached a file take it off, and deletes a file its record kept", async () => {
    const { api, as, upload, storage, count, events } = setup()
    const { file } = await upload("bob", inv1)
    await expect(api.detach({ ...inv1, fileId: file.id }, as("cy"))).rejects.toMatchObject({ code: "FORBIDDEN" })
    await api.detach({ ...inv1, fileId: file.id }, as("bob"))
    await expect(api.detach({ ...inv1, fileId: file.id }, as("bob"))).rejects.toMatchObject({ code: "NOT_FOUND" })
    expect(storage.objects.size).toBe(0)
    expect(await count(fileModel)).toBe(0)
    expect(events("attachment.removed")[0]?.data).toMatchObject({ reason: "detached" })
    expect(events("file.deleted")[0]?.data).toMatchObject({ reason: "detached" })
  })

  it("lets only a public record's own organization add files to it by default, or moderate them", async () => {
    const { api, as, upload } = setup({
      subjects: { page: { canModerate: ({ actor }) => actor.roles.includes("admin") } }
    })
    await expect(upload("gus", acmePage)).rejects.toMatchObject({ code: "FORBIDDEN" })
    await expect(upload("solo", acmePage)).rejects.toMatchObject({ code: "FORBIDDEN" })
    const { file } = await upload("bob", acmePage)
    await expect(api.detach({ ...acmePage, fileId: file.id }, as("gus"))).rejects.toMatchObject({ code: "FORBIDDEN" })
    await api.detach({ ...acmePage, fileId: file.id }, as("ada"))
    // A page outside organizations belongs to nobody in particular.
    expect((await upload("gus", { subjectType: "page", subjectId: "home" })).file.status).toBe("ready")
  })

  it("lets moderators and trusted server code take anyone's off", async () => {
    const { api, as, upload, events } = setup()
    const first = await upload("bob", inv1)
    const second = await upload("bob", inv1)
    await api.detach({ ...inv1, fileId: first.file.id }, as("ada"))
    await api.detach({ ...inv1, fileId: second.file.id })
    expect(events("attachment.removed").map((event) => (event.data as { reason: string }).reason)).toEqual([
      "moderated",
      "moderated"
    ])
  })

  it("end in one of the orders asked for when two reorders race", async () => {
    // Holds both reorders at `canUpload` until both have started, so each reads the order before the other saves.
    let release: (() => void) | undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let waiting = 0
    let racing = false
    const canUpload = async () => {
      if (racing) {
        waiting += 1
        if (waiting === 2) {
          release?.()
        }
        await gate
      }
      return true
    }
    const { api, as, upload } = setup({ subjects: { invoice: { canUpload } } })
    const [a, b, c] = [
      (await upload("bob", inv1)).file.id,
      (await upload("bob", inv1)).file.id,
      (await upload("bob", inv1)).file.id
    ]
    racing = true
    await Promise.all([
      api.reorder({ ...inv1, fileIds: [b, a, c] }, as("bob")),
      api.reorder({ ...inv1, fileIds: [a, c, b] }, as("bob"))
    ])
    const listed = (await api.listFiles({ subjectType: "invoice", subjectIds: ["inv-1"] }, as("bob"))).files["inv-1"]
    expect([
      [b, a, c],
      [a, c, b]
    ]).toContainEqual(listed?.map((entry) => entry.id))
    expect(listed?.map((entry) => entry.position)).toEqual([0, 1, 2])
  })

  it("reorders a record's files", async () => {
    const { api, as, upload, events } = setup()
    const ids = []
    for (const body of ["a", "b", "c"]) {
      ids.push((await upload("bob", inv1, text(body))).file.id)
    }
    const order = [ids[2], ids[0], ids[1]] as string[]
    await api.reorder({ ...inv1, fileIds: order }, as("cy"))
    const { files: listed } = await api.listFiles({ subjectType: "invoice", subjectIds: ["inv-1"] }, as("bob"))
    expect(listed["inv-1"]?.map((file) => file.id)).toEqual(order)
    expect(events("attachments.reordered")).toHaveLength(1)
    await api.reorder({ ...inv1, fileIds: order }, as("cy"))
    expect(events("attachments.reordered")).toHaveLength(1)
    await expect(api.reorder({ ...inv1, fileIds: order.slice(1) }, as("cy"))).rejects.toMatchObject({
      code: "CONFLICT"
    })
  })

  it("fills the place a removed file left", async () => {
    const { api, as, upload } = setup()
    const files = []
    for (const body of ["a", "b", "c"]) {
      files.push((await upload("bob", inv1, text(body))).file)
    }
    await api.detach({ ...inv1, fileId: files[0]?.id as string }, as("bob"))
    const { attachment } = await upload("bob", inv1, text("d"))
    expect(attachment?.position).toBe(3)
  })
})

describe("server code", () => {
  it("is refused like a signed-out visitor when it passes `actor: null`, and trusted when it names no one", async () => {
    const { api, as, upload, send } = setup()
    const { file } = await upload("bob", inv1)
    const draft = await upload("bob", { subjectType: "invoice" })
    const started = await api.createUpload({ ...inv1, name: "a.txt", contentType: "text/plain", size: 3 }, as("bob"))
    await send(started.upload, "abc")
    const visitor = { actor: null }
    const refused = { code: "UNAUTHENTICATED" }
    const onInvoice = { subjectType: "invoice", subjectIds: ["inv-1"] } as const
    expect(await api.listFiles(onInvoice, visitor)).toEqual({ files: { "inv-1": null } })
    await expect(api.getFile({ fileId: file.id }, visitor)).rejects.toMatchObject(refused)
    await expect(api.completeUpload({ fileId: started.file.id }, visitor)).rejects.toMatchObject(refused)
    await expect(api.detach({ ...inv1, fileId: file.id }, visitor)).rejects.toMatchObject(refused)
    await expect(api.deleteFile({ fileId: draft.file.id }, visitor)).rejects.toMatchObject(refused)
    // An author says who attaches the file, not that the call may.
    await expect(
      api.attach({ ...inv1, fileIds: [draft.file.id] }, { ...visitor, author: { type: "user", userId: "bob" } })
    ).rejects.toMatchObject(refused)

    expect(await api.getFile({ fileId: file.id })).toMatchObject({ file: { id: file.id } })
    await api.completeUpload({ fileId: started.file.id })
    await api.attach({ ...inv1, fileIds: [draft.file.id] }, { author: { type: "user", userId: "bob" } })
    await api.detach({ ...inv1, fileId: file.id })
    expect((await api.listFiles(onInvoice)).files["inv-1"]?.map((entry) => entry.id)).toEqual([
      started.file.id,
      draft.file.id
    ])
  })
})

describe("files on their own", () => {
  it("belong to the organization by default, or to their uploader", async () => {
    const { api, as, upload } = setup()
    const org = await upload("bob", {})
    const mine = await upload("bob", { owner: "user" })
    const solo = await upload("solo", {})
    expect([org.file.owner, mine.file.owner, solo.file.owner]).toEqual([
      { type: "org", id: "acme" },
      { type: "user", id: "bob" },
      { type: "user", id: "solo" }
    ])
    await expect(upload("solo", { owner: "org" })).rejects.toMatchObject({ code: "INVALID_INPUT" })
    expect((await api.getFile({ fileId: org.file.id }, as("cy"))).file.id).toBe(org.file.id)
    await expect(api.getFile({ fileId: mine.file.id }, as("cy"))).rejects.toMatchObject({ code: "NOT_FOUND" })
    await expect(api.getFile({ fileId: mine.file.id }, signedOut())).rejects.toMatchObject({ code: "UNAUTHENTICATED" })
    const page = await api.listOwnFiles({ owner: "org", limit: 1 }, as("cy"))
    expect(page.files.map((file) => file.id)).toEqual([org.file.id])
    expect(page.cursor).toBeNull()
    const own = await api.listOwnFiles({ owner: "user" }, as("bob"))
    expect(own.files.map((file) => file.id)).toEqual([mine.file.id])
    await expect(api.listOwnFiles({ owner: "org" }, as("solo"))).resolves.toEqual({ files: [], cursor: null })
  })

  it("go with their owner to another organization, but not with anyone else", async () => {
    const { api, as, identity, upload } = setup()
    const mine = await upload("bob", { owner: "user" })
    const ours = await upload("bob", {})
    const globex = { subjectType: "invoice", subjectId: "inv-globex" } as const
    // Gus sees Bob's file on a public page, but it isn't his to take to his organization.
    await api.attach({ subjectType: "page", subjectId: "about", fileIds: [mine.file.id] }, as("bob"))
    await expect(api.attach({ ...globex, fileIds: [mine.file.id] }, as("gus"))).rejects.toMatchObject({
      code: "INVALID_INPUT"
    })
    const elsewhere = { actor: { ...identity.actor("bob"), orgId: "globex" } }
    const { files } = await api.attach({ ...globex, fileIds: [mine.file.id] }, elsewhere)
    expect(files.map((file) => file.id)).toEqual([mine.file.id])
    await expect(api.attach({ ...globex, fileIds: [ours.file.id] }, elsewhere)).rejects.toMatchObject({
      code: "NOT_FOUND"
    })
    // Gus sees Acme's file on a booking anyone can see, but it stays in Acme. Bob sees Solo's own file on a page, but
    // it isn't his to bring into Acme.
    await api.attach({ ...bookAcme, fileIds: [ours.file.id] }, as("bob"))
    await expect(api.attach({ ...globex, fileIds: [ours.file.id] }, as("gus"))).rejects.toMatchObject({
      code: "INVALID_INPUT",
      message: "That file can't go on records in this organization."
    })
    const solos = await upload("solo", { owner: "user" })
    await api.attach({ subjectType: "page", subjectId: "about", fileIds: [solos.file.id] }, as("solo"))
    await expect(api.attach({ ...inv1, fileIds: [solos.file.id] }, as("bob"))).rejects.toMatchObject({
      code: "INVALID_INPUT",
      message: "That file can't go on records in this organization."
    })
    // It's in no organization, so it can't go on another page outside any either, except by its owner.
    const contact = { subjectType: "page", subjectId: "contact" } as const
    await expect(api.attach({ ...contact, fileIds: [solos.file.id] }, as("bob"))).rejects.toMatchObject({
      code: "INVALID_INPUT"
    })
    expect((await api.attach({ ...contact, fileIds: [solos.file.id] }, as("solo"))).files).toHaveLength(1)
  })

  it("page newest first", async () => {
    const { api, as, upload } = setup()
    const ids = []
    for (const body of ["a", "b", "c"]) {
      ids.push((await upload("bob", { owner: "user" }, text(body))).file.id)
    }
    const first = await api.listOwnFiles({ owner: "user", limit: 2 }, as("bob"))
    const second = await api.listOwnFiles({ owner: "user", limit: 2, cursor: first.cursor as string }, as("bob"))
    expect([...first.files, ...second.files].map((file) => file.id).sort()).toEqual([...ids].sort())
    expect(second.cursor).toBeNull()
    await expect(api.listOwnFiles({ owner: "user", cursor: "nope" }, as("bob"))).rejects.toMatchObject({
      code: "INVALID_INPUT"
    })
  })

  it("go on several records and stay when taken off", async () => {
    const { api, as, upload, storage } = setup()
    const { file } = await upload("bob", {}, { name: "logo.png", contentType: "image/png", bytes: "logo" })
    await api.attach({ ...inv1, fileIds: [file.id] }, as("cy"))
    await api.attach({ subjectType: "invoice", subjectId: "inv-2", fileIds: [file.id] }, as("cy"))
    await api.detach({ ...inv1, fileId: file.id }, as("cy"))
    expect(storage.objects.size).toBe(1)
    await expect(
      api.attach({ subjectType: "invoice", subjectId: "inv-globex", fileIds: [file.id] }, as("gus"))
    ).rejects.toMatchObject({ code: "NOT_FOUND" })
    await expect(api.deleteFile({ fileId: file.id }, as("cy"))).rejects.toMatchObject({ code: "FORBIDDEN" })
    await api.deleteFile({ fileId: file.id }, as("ada"))
    expect((await api.listFiles({ subjectType: "invoice", subjectIds: ["inv-2"] }, as("cy"))).files["inv-2"]).toEqual(
      []
    )
    expect(storage.objects.size).toBe(0)
  })

  it("can't be deleted by a colleague who sees one on a record", async () => {
    const { api, as, upload } = setup()
    const { file } = await upload("bob", { owner: "user" })
    const tries = async () =>
      Promise.all(
        (["cy", "gus"] as const).map(async (id) =>
          api.deleteFile({ fileId: file.id }, as(id)).then(
            () => null,
            (error: { code: string }) => error.code
          )
        )
      )
    expect(await tries()).toEqual(["NOT_FOUND", "NOT_FOUND"])
    await api.attach({ ...inv1, fileIds: [file.id] }, as("bob"))
    expect((await api.getFile({ fileId: file.id }, as("cy"))).file.owner).toEqual({ type: "user", id: "bob" })
    expect(await tries()).toEqual(["FORBIDDEN", "NOT_FOUND"])
    expect((await api.getFile({ fileId: file.id }, as("bob"))).file.status).toBe("ready")
  })

  it("need `standalone`, and a file on a record is removed from it rather than deleted", async () => {
    const { api, as, upload } = setup({ standalone: undefined })
    await expect(api.createUpload({ name: "a", contentType: "text/plain", size: 1 }, as("bob"))).rejects.toMatchObject({
      code: "INVALID_INPUT"
    })
    await expect(api.getSettings({}, as("bob"))).rejects.toMatchObject({ code: "INVALID_INPUT" })
    const { file } = await upload("bob", inv1)
    await expect(api.deleteFile({ fileId: file.id }, as("bob"))).rejects.toMatchObject({ code: "CONFLICT" })
    await expect(api.deleteFile({ fileId: file.id }, as("gus"))).rejects.toMatchObject({ code: "NOT_FOUND" })
  })

  it("can be refused by `canUpload`", async () => {
    const { api, as } = setup({ standalone: { canUpload: (actor) => actor.roles.includes("admin") } })
    await expect(api.createUpload({ name: "a", contentType: "text/plain", size: 1 }, as("bob"))).rejects.toMatchObject({
      code: "FORBIDDEN"
    })
  })
})

describe("records that change", () => {
  it("lose their files a page at a time when removed", async () => {
    const { api, upload, storage, events } = setup()
    await upload("bob", inv1)
    await upload("bob", inv1)
    expect(await api.removeSubject(inv1)).toEqual({ removed: 2, done: true })
    expect(storage.objects.size).toBe(0)
    expect(events("subject.changed")).toHaveLength(1)
    expect(events("subject.removed")).toHaveLength(1)
  })

  it("take their files along when they move, once server code moves them", async () => {
    const { api, as, upload } = setup()
    const { file } = await upload("bob", inv1)
    invoices.set("inv-1", { orgId: "globex" })
    try {
      expect(
        (await api.listFiles({ subjectType: "invoice", subjectIds: ["inv-1"] }, as("gus"))).files["inv-1"]
      ).toEqual([])
      expect(await api.moveSubject({ ...inv1, toOrgId: "globex" })).toEqual({ moved: 1, done: true })
      const { files: listed } = await api.listFiles({ subjectType: "invoice", subjectIds: ["inv-1"] }, as("gus"))
      expect(listed["inv-1"]?.map((entry) => [entry.id, entry.orgId])).toEqual([[file.id, "globex"]])
    } finally {
      invoices.set("inv-1", { orgId: "acme" })
    }
  })

  it("keep their order when they move", async () => {
    const { api, as, upload } = setup()
    const ids: string[] = []
    for (let index = 0; index < 3; index += 1) {
      ids.push((await upload("bob", inv1)).file.id)
    }
    const order = [...ids].reverse()
    await api.reorder({ ...inv1, fileIds: order }, as("bob"))
    invoices.set("inv-1", { orgId: "globex" })
    try {
      expect(await api.moveSubject({ ...inv1, toOrgId: "globex" })).toEqual({ moved: 3, done: true })
      const { files: listed } = await api.listFiles({ subjectType: "invoice", subjectIds: ["inv-1"] }, as("gus"))
      expect(listed["inv-1"]?.map((entry) => entry.id)).toEqual(order)
    } finally {
      invoices.set("inv-1", { orgId: "acme" })
    }
  })

  it("lose a person's own files and drafts when the person is removed", async () => {
    const { api, upload, storage, events } = setup()
    await upload("bob", { owner: "user" })
    await upload("bob", { subjectType: "invoice" })
    const onRecord = await upload("bob", inv1)
    expect(await api.removeUser({ userId: "bob" })).toEqual({ removed: 2, done: true })
    expect([...storage.objects.keys()]).toEqual([`attachments/${onRecord.file.id}`])
    expect(events("user.removed")).toHaveLength(1)
  })

  it("keep a draft that an attach put on a record while its uploader was being removed", async () => {
    const { app, api, as, upload, storage, events } = setup()
    const { file } = await upload("solo", { subjectType: "booking" })
    const batch = app.db.batch.bind(app.db)
    let reached!: () => void
    const atBatch = new Promise<void>((resolve) => (reached = resolve))
    let release!: () => void
    const mayGo = new Promise<void>((resolve) => (release = resolve))
    let calls = 0
    // The removal read the draft before the attach, and writes after it.
    app.db.batch = async (operations) => {
      calls += 1
      if (calls === 1) {
        reached()
        await mayGo
      }
      return batch(operations)
    }
    const removing = api.removeUser({ userId: "solo" })
    await atBatch
    await api.attach({ ...bookAcme, fileIds: [file.id] }, as("solo"))
    release()
    expect(await removing).toEqual({ removed: 0, done: true })
    app.db.batch = batch
    expect(await api.getFile({ fileId: file.id }, as("bob"))).toMatchObject({
      file: { status: "ready", orgId: "acme" }
    })
    expect(storage.objects.has(`attachments/${file.id}`)).toBe(true)
    expect(events("file.deleted")).toEqual([])
    // It isn't remembered as removed, so it can still come off its record.
    await api.detach({ ...bookAcme, fileId: file.id }, as("solo"))
  })

  it("go to another user with their uploader, such as a guest who signs up", async () => {
    const { api, as, upload, events } = setup()
    const draft = await upload("solo", { subjectType: "booking" })
    const own = await upload("solo", { owner: "user" })
    const attached = await upload("solo", { subjectType: "booking" })
    await api.attach({ ...bookAcme, fileIds: [attached.file.id] }, as("solo"))
    expect(await api.moveUser({ userId: "solo", toUserId: "bob" })).toEqual({ files: 3, attachments: 1 })
    expect(events("user.moved")[0]?.data).toEqual({ userId: "solo", toUserId: "bob" })
    await expect(api.attach({ ...bookAcme, fileIds: [draft.file.id] }, as("solo"))).rejects.toMatchObject({
      code: "NOT_FOUND"
    })
    const { files } = await api.attach({ ...bookAcme, fileIds: [draft.file.id, own.file.id] }, as("bob"))
    expect(files.map((file) => file.id)).toEqual([draft.file.id, own.file.id])
    expect((await api.listOwnFiles({ owner: "user" }, as("bob"))).files.map((file) => file.id)).toEqual([own.file.id])
    await api.detach({ ...bookAcme, fileId: attached.file.id }, as("bob"))
    expect(await api.moveUser({ userId: "bob", toUserId: "bob" })).toEqual({ files: 0, attachments: 0 })
  })

  it("keep a draft that an attach put on a record while it was being deleted", async () => {
    const { app, api, as, upload, storage, events } = setup()
    const { file } = await upload("solo", { subjectType: "booking" })
    const batch = app.db.batch.bind(app.db)
    let reached!: () => void
    const atBatch = new Promise<void>((resolve) => (reached = resolve))
    let release!: () => void
    const mayGo = new Promise<void>((resolve) => (release = resolve))
    let calls = 0
    // The delete read the draft before the attach, and writes after it.
    app.db.batch = async (operations) => {
      calls += 1
      if (calls === 1) {
        reached()
        await mayGo
      }
      return batch(operations)
    }
    const deleting = api.deleteFile({ fileId: file.id }, as("solo"))
    await atBatch
    await api.attach({ ...bookAcme, fileIds: [file.id] }, as("solo"))
    release()
    await expect(deleting).rejects.toMatchObject({ code: "CONFLICT" })
    app.db.batch = batch
    expect(storage.objects.has(`attachments/${file.id}`)).toBe(true)
    expect(events("file.deleted")).toEqual([])
    expect(await api.getFile({ fileId: file.id }, as("bob"))).toMatchObject({ file: { status: "ready" } })
  })

  it("lose a person's unfinished uploads when the person is removed, an organization's too, a page a call", async () => {
    const { api, as, upload, count } = setup()
    const input = { name: "x.txt", contentType: "text/plain", size: 1 }
    for (let index = 0; index < 20; index += 1) {
      await api.createUpload({ owner: "org", ...input }, as("bob"))
    }
    await api.createUpload({ owner: "user", ...input }, as("bob"))
    const finished = await upload("bob", { owner: "org" })
    const calls = [await api.removeUser({ userId: "bob" }), await api.removeUser({ userId: "bob" })]
    expect(calls.map(({ done }) => done)).toEqual([false, true])
    expect(calls[0]!.removed + calls[1]!.removed).toBe(21)
    expect(await count(fileModel)).toBe(1)
    expect((await api.getFile({ fileId: finished.file.id }, as("cy"))).file.id).toBe(finished.file.id)
  })

  it("take back an attachment whose record went away while it was saved", async () => {
    const { api, as, upload, count, events } = setup()
    const { file } = await upload("bob", { subjectType: "invoice" })
    vanishing.set("inv-2", 1)
    try {
      await expect(
        api.attach({ subjectType: "invoice", subjectId: "inv-2", fileIds: [file.id] }, as("bob"))
      ).rejects.toMatchObject({ code: "NOT_FOUND" })
    } finally {
      vanishing.clear()
    }
    expect([await count(fileModel), await count(attachmentModel)]).toEqual([0, 0])
    expect(events("attachment.removed")[0]?.data).toMatchObject({ reason: "withdrawn" })
  })
})

describe("over HTTP", () => {
  const base = "/api/apps/attachments"
  /** A call as a client that isn't this package's makes it. */
  function calls() {
    const server = setup()
    const call = async (method: string, path: string, body?: unknown, userId: "bob" | "cy" | "gus" | null = "bob") =>
      server.request(
        `${base}${path}`,
        {
          method,
          ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
        },
        userId ?? undefined
      )
    return { ...server, call }
  }
  const codeOf = async (response: Response) => [
    response.status,
    ((await response.json()) as { error: { code: string } }).error.code
  ]
  const note = { name: "notes.txt", contentType: "text/plain", size: 5 }

  it("starts an upload with 201 and where the file is, takes its bytes and finishes it, twice the same", async () => {
    const { call, request } = calls()
    const created = await call("POST", "/files", { ...note, ...inv1 })
    expect(created.status).toBe(201)
    const { file, upload } = (await created.json()) as {
      file: { id: string }
      upload: { url: string; method: string; headers: Record<string, string> }
    }
    expect(created.headers.get("location")).toBe(`${base}/files/${file.id}`)
    expect(upload).toMatchObject({
      url: `${base}/files/${file.id}/content`,
      method: "PUT",
      headers: { "content-type": "text/plain", "upload-token": expect.any(String) }
    })
    expect(await codeOf(await call("PUT", `/files/${file.id}/completion`))).toEqual([409, "CONFLICT"])
    const sent = await request(upload.url, { method: "PUT", headers: upload.headers, body: "hello" })
    expect(sent.status).toBe(204)
    const finished = await call("PUT", `/files/${file.id}/completion`)
    expect(finished.status).toBe(200)
    const answer = await finished.json()
    expect(answer).toMatchObject({
      file: { id: file.id, status: "ready", orgId: "acme", owner: null },
      attachment: { id: file.id, position: 0, attachedBy: "bob" }
    })
    expect(await (await call("PUT", `/files/${file.id}/completion`)).json()).toEqual(answer)
    const read = await request(created.headers.get("location") as string, {}, "bob")
    expect(await read.json()).toEqual({ file: (answer as { file: unknown }).file })
  })

  it("lists the files on several records, with null for one that isn't there or can't be seen", async () => {
    const { call, upload } = calls()
    const { file } = await upload("bob", inv1)
    const list = await call(
      "GET",
      "?subjectType=invoice&subjectIds=inv-1&subjectIds=inv-2&subjectIds=inv-globex&subjectIds=nope"
    )
    expect(list.status).toBe(200)
    expect(await list.json()).toMatchObject({
      files: { "inv-1": [{ id: file.id }], "inv-2": [], "inv-globex": null, nope: null }
    })
  })

  it("lists files on their own, a page at a time", async () => {
    const { call, upload } = calls()
    await upload("bob", {})
    await upload("bob", {})
    const first = (await (await call("GET", "/files?owner=org&limit=1", undefined, "cy")).json()) as {
      files: unknown[]
      cursor: string
    }
    expect(first.files).toMatchObject([{ owner: { type: "org", id: "acme" } }])
    const second = await call("GET", `/files?owner=org&limit=1&cursor=${encodeURIComponent(first.cursor)}`)
    expect(await second.json()).toMatchObject({ files: [{ orgId: "acme" }], cursor: null })
  })

  it("puts drafts on a record, in the order asked for, also ones that are there", async () => {
    const { call, upload, events } = calls()
    const there = await upload("bob", inv1, text("there"))
    const draft = await upload("bob", { subjectType: "invoice" }, text("draft"))
    const path = "/subjects/invoice/inv-1/files"
    const fileIds = [draft.file.id, there.file.id]
    const attached = await call("POST", path, { fileIds })
    expect(attached.status).toBe(200)
    expect(await attached.json()).toMatchObject({
      files: [
        { id: draft.file.id, position: 1 },
        { id: there.file.id, position: 0 }
      ]
    })
    expect(await (await call("POST", path, { fileIds })).json()).toMatchObject({ files: fileIds.map((id) => ({ id })) })
    expect(events("attachment.added")).toHaveLength(2)
    expect((await call("PUT", "/subjects/invoice/inv-1/file-order", { fileIds })).status).toBe(204)
    expect(await codeOf(await call("PUT", "/subjects/invoice/inv-1/file-order", { fileIds: [] }))).toEqual([
      409,
      "CONFLICT"
    ])
  })

  it("takes a file off a record with 204, and says it isn't there the second time", async () => {
    const { call, upload } = calls()
    const { file } = await upload("bob", inv1)
    const path = `/subjects/invoice/inv-1/files/${file.id}`
    const removed = await call("DELETE", path)
    expect([removed.status, await removed.text()]).toEqual([204, ""])
    expect(await codeOf(await call("DELETE", path))).toEqual([404, "NOT_FOUND"])
  })

  it("deletes a file with 204, then 404, and answers 409 for one a record keeps", async () => {
    const { call, upload } = calls()
    const kept = await upload("bob", inv1)
    expect(await codeOf(await call("DELETE", `/files/${kept.file.id}`))).toEqual([409, "CONFLICT"])
    expect(await codeOf(await call("DELETE", `/files/${kept.file.id}`, undefined, "gus"))).toEqual([404, "NOT_FOUND"])
    const own = await upload("bob", { owner: "user" })
    const removed = await call("DELETE", `/files/${own.file.id}`)
    expect([removed.status, await removed.text()]).toEqual([204, ""])
    expect(await codeOf(await call("DELETE", `/files/${own.file.id}`))).toEqual([404, "NOT_FOUND"])
    expect(await codeOf(await call("DELETE", "/files/nope", undefined, null))).toEqual([401, "UNAUTHENTICATED"])
  })

  it("reads the limits of a kind of record, and of files on their own", async () => {
    const { call } = calls()
    expect(await (await call("GET", "/settings?subjectType=invoice")).json()).toMatchObject({ maxFiles: 3 })
    expect(await (await call("GET", "/settings")).json()).toMatchObject({ maxFiles: null })
  })

  it("refuses a field a call doesn't take", async () => {
    const { call, upload } = calls()
    const { file } = await upload("bob", inv1)
    for (const response of [
      await call("GET", "?subjectType=invoice&subjectIds=inv-1&order=name"),
      await call("GET", "/files?owner=user&status=ready"),
      await call("GET", `/files/${file.id}?width=100`),
      await call("POST", "/files", { ...note, ...inv1, orgId: "globex" }),
      await call("POST", "/subjects/invoice/inv-1/files", { fileIds: [file.id], position: 0 }),
      await call("GET", "/settings?type=invoice")
    ]) {
      expect(await codeOf(response)).toEqual([400, "INVALID_INPUT"])
    }
  })

  it("shows or downloads a file, and refuses other values of `download` and `width`", async () => {
    const { call, upload } = calls()
    const { file } = await upload("bob", inv1, { name: "a.png", contentType: "image/png", bytes: "png" })
    const path = `/files/${file.id}/content`
    const kindOf = async (query: string) =>
      (await call("GET", `${path}${query}`)).headers.get("content-disposition")?.split(";")[0]
    expect(await kindOf("")).toBe("inline")
    expect(await kindOf("?download=false")).toBe("inline")
    expect(await kindOf("?download=true")).toBe("attachment")
    // Without previews, a width serves the original. What passes a link on may add fields of its own.
    expect(await (await call("GET", `${path}?width=133.5&ref=mail`)).text()).toBe("png")
    for (const query of ["download=1", "download=", "width=0", "width=-5", "width=wide", "width=", "width=Infinity"]) {
      expect(await codeOf(await call("GET", `${path}?${query}`))).toEqual([400, "INVALID_INPUT"])
    }
  })
})

describe("client events", () => {
  it("tell viewers who can see the record that its files changed", async () => {
    const { api, as, upload, events, identity } = setup()
    await upload("bob", inv1)
    const [added] = events("attachment.added")
    const event = added as NonNullable<typeof added>
    expect(await api.toClientEvent({ event, viewer: identity.actor("cy") })).toEqual({
      id: event.id,
      type: "subject.changed",
      ...inv1
    })
    expect(await api.toClientEvents({ event, viewers: [identity.actor("gus"), null, identity.actor("ada")] })).toEqual([
      null,
      null,
      { id: event.id, type: "subject.changed", ...inv1 }
    ])
    expect(
      await api.toClientEvent({ event: events("file.uploaded")[0] as typeof event, viewer: as("cy").actor })
    ).toBeNull()
  })
})

describe("the file subject type", () => {
  it("lets other features attach to files people can see", async () => {
    const { app, identity, upload } = setup()
    const { file } = await upload("bob", inv1)
    const ref = { subjectType: "attachments.file", subjectId: file.id }
    expect(await app.subjects.canView(identity.actor("cy"), ref)).toBe(true)
    expect(await app.subjects.canView(identity.actor("gus"), ref)).toBe(false)
    expect(await app.subjects.isPublic(ref)).toBe(false)
    expect(await app.subjects.getOrgId(ref)).toBe("acme")
  })
})

describe("options", () => {
  const storage = memoryStorage()

  it("are checked when the feature is created", () => {
    expect(() => attachments({ storage })).toThrow(/at least one subject type/)
    expect(() => attachments({ storage, subjects: { invoice: { maxFiles: 31 } } })).toThrow(/maxFiles/)
    expect(() => attachments({ storage, subjects: { invoice: { contentTypes: ["pdf"] } } })).toThrow(/media type/)
    expect(() => attachments({ storage, subjects: { invoice: {} }, path: "/" })).toThrow(/path/)
    expect(() => attachments({ storage, subjects: { invoice: {} }, baseUrl: "https://a.test/x" })).toThrow(/origin/)
    expect(() => attachments({ storage, subjects: { invoice: {} }, secret: "short" })).toThrow(/32 characters/)
    expect(() => attachments({ storage, subjects: { invoice: {} }, uploadTtl: 0 })).toThrow(/uploadTtl/)
    expect(() => attachments({ storage, subjects: { invoice: {} }, maxSize: 0 })).toThrow(/maxSize/)
    expect(() => attachments({ storage, subjects: { invoice: {} }, maxDrafts: 0 })).toThrow(/maxDrafts/)
    expect(() =>
      attachments({ storage, subjects: { invoice: {} }, previews: { widths: [0], transform: () => new Response() } })
    ).toThrow(/widths/)
  })

  it("subscribe to comments only when comments' records have files", () => {
    expect(attachments({ storage, subjects: { invoice: {} } }).on).toBeUndefined()
    expect(Object.keys(attachments({ storage, subjects: { "comments.comment": {} } }).on?.comments ?? {})).toEqual([
      "comment.deleted",
      "thread.deleted",
      "thread.moved"
    ])
  })

  it("return absolute URLs with a base URL, and routes at the path", async () => {
    const feature = attachments({ storage, subjects: { invoice: {} }, path: "/files/", baseUrl: "https://cdn.test" })
    expect(feature.routes.upload.path).toBe("/files/files/:fileId/content")
    expect(feature.routes.download.path).toBe("/files/files/:fileId/content")
    const { api, as } = setup({ baseUrl: "https://cdn.test" })
    const created = await api.createUpload(
      { ...inv1, name: "a b.txt", contentType: "Text/Plain; charset=utf-8", size: 1 },
      as("bob")
    )
    expect(created.upload.url).toMatch(/^https:\/\/cdn\.test\/api\/apps\/attachments\/files\/[^/]+\/content$/)
    expect(created.file.contentType).toBe("text/plain")
  })

  it("report the limits for a picker", async () => {
    const { api, as } = setup()
    expect(await api.getSettings({ subjectType: "invoice" }, as("bob"))).toEqual({
      contentTypes: ["image/*", "application/pdf", "text/plain"],
      maxSize: 1000,
      maxFiles: 3
    })
    expect(await api.getSettings({}, as("bob"))).toEqual({
      contentTypes: null,
      maxSize: 25 * 1024 * 1024,
      maxFiles: null
    })
    await expect(api.getSettings({ subjectType: "nope" as "invoice" }, as("bob"))).rejects.toMatchObject({
      code: "INVALID_INPUT"
    })
  })
})

describe("tables", () => {
  it("hold one row per file and per attachment", async () => {
    const { upload, count } = setup()
    await upload("bob", inv1)
    expect([await count(fileModel), await count(attachmentModel)]).toEqual([1, 1])
  })
})
