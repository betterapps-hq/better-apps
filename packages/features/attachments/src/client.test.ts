import { BetterAppsClientError, createBetterAppsClient } from "better-apps/client"
import { describe, expect, it, vi } from "vite-plus/test"
import { inv1, secret } from "../test/app"
import { browser, pick } from "../test/browser"
import { createAttachmentsClient, fileUrl, subjectKey } from "./client"
import { attachmentsHttp } from "./http"

const key1 = subjectKey("invoice", "inv-1")
const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms))
/** Waits until a check passes, however slow the computer is, short of the test's own timeout. */
const until = (check: () => void | Promise<void>) => vi.waitFor(check, { interval: 5, timeout: 20_000 })

describe("attachments client", () => {
  it.each(["detach", "reorder", "upload"] as const)(
    "stops %s if showing its preview resets the viewer",
    async (action) => {
      const { attachments, requests } = browser()
      const stop = attachments.store.subscribe(() => {
        stop()
        attachments.reset()
      })
      const writes = {
        detach: () => attachments.detach({ ...inv1, fileId: "first" }),
        reorder: () => attachments.reorder({ ...inv1, fileIds: ["second", "first"] }),
        upload: () => attachments.upload(pick("private"), inv1)
      }
      await expect(writes[action]()).rejects.toMatchObject({ code: "ABORTED" })
      expect(requests).toEqual([])
      expect(attachments.store.getSnapshot().uploads).toEqual({})
    }
  )

  it.each([401, 403, 503])("keeps previously loaded records only for temporary failures (%i)", async (status) => {
    const { client, upload } = browser()
    await upload("bob", inv1)
    const call = vi.fn<typeof client.$call>(client.$call)
    const attachments = createAttachmentsClient({ ...client, $call: call })
    await attachments.load("invoice", ["inv-1"])
    const records = () => attachments.store.getSnapshot().subjects[key1]?.files
    expect(records()).toHaveLength(1)
    const error = new BetterAppsClientError("HTTP_ERROR", "", { status })
    call.mockRejectedValueOnce(error)
    await expect(attachments.load("invoice", ["inv-1"])).rejects.toBe(error)
    expect(records()).toHaveLength(status === 503 ? 1 : 0)
  })

  it("resolves callers on the first page when the next page fails", async () => {
    const { client } = browser()
    const call = vi.fn<typeof client.$call>(client.$call)
    const attachments = createAttachmentsClient({ ...client, $call: call })
    const error = new BetterAppsClientError("HTTP_ERROR", "", { status: 503 })
    call.mockImplementationOnce(client.$call).mockRejectedValueOnce(error)
    const first = attachments.load(
      "invoice",
      Array.from({ length: 20 }, (_, i) => `inv-${i + 1}`)
    )
    const next = attachments.load("invoice", ["inv-21"])
    await Promise.all([expect(first).resolves.toBeUndefined(), expect(next).rejects.toBe(error)])
    expect(attachments.store.getSnapshot().subjects[key1]?.state).toBe("ready")
  })

  it("loads records asked for in the same tick in one call, 20 a call", async () => {
    const { attachments, requests, upload } = browser()
    await upload("bob", inv1)
    await Promise.all([
      attachments.load("invoice", ["inv-1"]),
      attachments.load("invoice", ["inv-2", "inv-1"]),
      attachments.load(
        "invoice",
        Array.from({ length: 25 }, (_, index) => `x-${index}`)
      )
    ])
    expect(requests).toEqual(["listFiles", "listFiles"])
    const subject = attachments.store.getSnapshot().subjects[key1]
    expect(subject?.state).toBe("ready")
    expect(subject?.files[0]?.createdAt).toBeInstanceOf(Date)
    expect(subject?.files[0]?.attachedAt).toBeInstanceOf(Date)
  })

  it("splits a load whose ids don't fit in one address, and shows no files for records that aren't there", async () => {
    const { attachments, requests } = browser()
    const ids = Array.from({ length: 20 }, (_, index) => `${"é".repeat(140)}${index}`)
    await attachments.load("invoice", ids)
    expect(requests.length).toBeGreaterThan(1)
    const { subjects } = attachments.store.getSnapshot()
    expect(ids.map((id) => subjects[subjectKey("invoice", id)])).toEqual(
      ids.map(() => ({ files: [], state: "ready", error: null, pending: [] }))
    )
  })

  it("marks a failed load", async () => {
    const { attachments } = browser()
    await expect(attachments.load("ticket" as "invoice", ["t-1"])).rejects.toMatchObject({ code: "INVALID_INPUT" })
    expect(attachments.store.getSnapshot().subjects[subjectKey("ticket", "t-1")]?.state).toBe("error")
  })

  it("keeps the files already on the record when uploading before the first read", async () => {
    const { attachments, upload } = browser()
    const { file } = await upload("bob", inv1)
    const added = await attachments.upload(pick("next"), inv1)
    expect(attachments.store.getSnapshot().subjects[key1]?.files.map((row) => row.id)).toEqual([file.id, added.id])
  })

  it("keeps existing files when an upload finishes during the first read", async () => {
    const { attachments, answered, holdAnswer, upload } = browser()
    const { file } = await upload("bob", inv1)
    const release = holdAnswer("listFiles")
    const loading = attachments.load("invoice", ["inv-1"])
    await until(() => expect(answered).toContain("listFiles"))
    const uploading = attachments.upload(pick("next"), inv1)
    await until(() => expect(answered).toContain("completeUpload"))
    await tick()
    release()
    const [added] = await Promise.all([uploading, loading])
    expect(attachments.store.getSnapshot().subjects[key1]?.files.map((row) => row.id)).toEqual([file.id, added.id])
  })

  it.each(["detach", "reorder"] as const)(
    "keeps the full list when %s finishes during the first read",
    async (action) => {
      const { client, upload, answered } = browser()
      const first = (await upload("bob", inv1)).file.id
      const second = (await upload("bob", inv1)).file.id
      let release!: () => void
      const gate = new Promise<void>((resolve) => {
        release = resolve
      })
      const call = vi.fn<typeof client.$call>(client.$call).mockImplementationOnce(async (...args) => {
        const result = await client.$call(...args)
        await gate
        return result
      })
      const attachments = createAttachmentsClient({ ...client, $call: call })
      const loading = attachments.load("invoice", ["inv-1"])
      await until(() => expect(answered).toContain("listFiles"))
      if (action === "detach") {
        await attachments.detach({ ...inv1, fileId: first })
      } else {
        await attachments.reorder({ ...inv1, fileIds: [second, first] })
      }
      release()
      await loading
      const files = attachments.store.getSnapshot().subjects[key1]?.files
      expect(files?.map((file) => file.id)).toEqual(action === "detach" ? [second] : [second, first])
    }
  )

  it("uploads onto a record with progress, and adds the file to the record", async () => {
    const { attachments, progress } = browser()
    await attachments.load("invoice", ["inv-1"])
    const file = await attachments.upload(pick("hello"), inv1)
    expect(file).toMatchObject({ name: "notes.txt", size: 5, status: "ready" })
    expect(progress).toEqual([2])
    const uploads = Object.values(attachments.store.getSnapshot().uploads)
    expect(uploads).toMatchObject([{ state: "done", loaded: 5, size: 5, file: { id: file.id } }])
    expect(attachments.store.getSnapshot().subjects[key1]?.files.map((entry) => entry.id)).toEqual([file.id])
  })

  it("uploads straight to storage when it signs uploads", async () => {
    const { attachments, storage } = browser("bob", {}, { signedUploads: true })
    const file = await attachments.upload(pick("direct"), inv1)
    expect(storage.objects.has(`attachments/${file.id}`)).toBe(true)
  })

  it("leaves sending the bytes to another engine, such as UploadCN's, between its two steps", async () => {
    const { attachments, send } = browser()
    await attachments.load("invoice", ["inv-1"])
    const prepared = await attachments.prepareUpload(pick("engine"), inv1)
    expect(prepared.file).toMatchObject({ name: "notes.txt", status: "pending" })
    expect((await send(prepared.upload, "engine")).status).toBe(204)
    const file = await attachments.finishUpload(prepared)
    expect(file).toMatchObject({ id: prepared.file.id, status: "ready" })
    expect(attachments.store.getSnapshot().subjects[key1]?.files.map((entry) => entry.id)).toEqual([file.id])
    expect(attachments.store.getSnapshot().uploads).toEqual({})
  })

  it("shows a file whose first finish committed but whose answer never arrived", async () => {
    const { attachments, send, api, as } = browser()
    await attachments.load("invoice", ["inv-1"])
    const prepared = await attachments.prepareUpload(pick("engine"), inv1)
    await send(prepared.upload, "engine")
    // The finish the browser never heard back from.
    await api.completeUpload({ fileId: prepared.file.id }, as("bob"))
    const file = await attachments.finishUpload(prepared)
    expect(attachments.store.getSnapshot().subjects[key1]?.files.map((entry) => entry.id)).toEqual([file.id])
  })

  it("refuses a file the loaded limits don't allow, without a call", async () => {
    const { attachments, requests } = browser()
    await attachments.loadSettings("invoice")
    await expect(attachments.upload(pick("x", "a.zip", "application/zip"), inv1)).rejects.toMatchObject({
      code: "INVALID_INPUT"
    })
    await expect(attachments.upload(pick("x".repeat(1001)), inv1)).rejects.toMatchObject({
      code: "PAYLOAD_TOO_LARGE",
      message: "Files here can be up to 1000 bytes.",
      status: 413
    })
    expect(requests).toEqual(["getSettings"])
    expect(Object.values(attachments.store.getSnapshot().uploads).map((upload) => upload.state)).toEqual([
      "error",
      "error"
    ])
  })

  it("reports a refused upload and a failed send", async () => {
    const { attachments } = browser()
    await expect(
      attachments.upload(pick("x"), { subjectType: "invoice", subjectId: "inv-locked" })
    ).rejects.toMatchObject({ code: "FORBIDDEN" })
    const { app, identity } = browser()
    const fresh = createBetterAppsClient<typeof app>({
      baseURL: "https://app.test",
      http: { attachments: attachmentsHttp },
      fetch: async (url, init) => {
        const headers = new Headers(init.headers)
        headers.set("x-better-apps-test-user", "bob")
        return app.handler(new Request(url, { ...init, headers }))
      }
    })
    expect(identity.headers("bob")).toHaveProperty("x-better-apps-test-user")
    const broken = createAttachmentsClient(fresh, { transport: async () => ({ status: 500 }) })
    await expect(broken.upload(pick("x"), inv1)).rejects.toMatchObject({ code: "UPLOAD_FAILED" })
  })

  it("cancels an upload under way and deletes what the server knew of it", async () => {
    const { attachments, stallUploads, count, requests, progress } = browser()
    stallUploads(true)
    const started = attachments.startUpload(pick("slow"), inv1)
    await until(() => expect(progress).toHaveLength(1))
    expect(await count("attachments.file")).toBe(1)
    attachments.cancel(started.id)
    await expect(started.done).rejects.toMatchObject({ code: "ABORTED" })
    expect(attachments.store.getSnapshot().uploads[started.id]?.state).toBe("cancelled")
    await until(async () => expect(await count("attachments.file")).toBe(0))
    expect(requests).toContain("deleteFile")
    attachments.dismiss([started.id])
    expect(attachments.store.getSnapshot().uploads).toEqual({})
  })

  it("ignores an answer that was read before the draft was attached", async () => {
    const { attachments, answered, holdAnswer } = browser()
    const draft = await attachments.upload(pick("draft"), { subjectType: "invoice" })
    const release = holdAnswer("listFiles")
    const loading = attachments.load("invoice", ["inv-1"])
    await until(() => expect(answered).toContain("listFiles"))
    const attaching = attachments.attach({ ...inv1, fileIds: [draft.id] })
    await until(() => expect(answered).toContain("attach"))
    await tick()
    release()
    await Promise.all([loading, attaching])
    expect(attachments.store.getSnapshot().subjects[key1]?.files.map((file) => file.id)).toEqual([draft.id])
  })

  it("attaches drafts and loads the record again", async () => {
    const { attachments } = browser()
    const draft = await attachments.upload(pick("draft"), { subjectType: "invoice" })
    const attached = await attachments.attach({ subjectType: "invoice", subjectId: "inv-2", fileIds: [draft.id] })
    expect(attached.map((file) => file.id)).toEqual([draft.id])
    expect(
      attachments.store.getSnapshot().subjects[subjectKey("invoice", "inv-2")]?.files.map((file) => file.id)
    ).toEqual([draft.id])
  })

  it("takes a file off at once, and puts it back when the server refuses", async () => {
    const { attachments, upload, hold } = browser("cy")
    const { file } = await upload("bob", inv1)
    const mine = await attachments.upload(pick("mine"), inv1)
    await attachments.load("invoice", ["inv-1"])
    const release = hold("detach")
    const detaching = attachments.detach({ ...inv1, fileId: mine.id })
    expect(attachments.store.getSnapshot().subjects[key1]?.files.map((entry) => entry.id)).toEqual([file.id])
    expect(attachments.store.getSnapshot().subjects[key1]?.pending).toEqual([mine.id])
    release()
    await detaching
    expect(attachments.store.getSnapshot().subjects[key1]?.pending).toEqual([])
    await expect(attachments.detach({ ...inv1, fileId: file.id })).rejects.toMatchObject({ code: "FORBIDDEN" })
    expect(attachments.store.getSnapshot().subjects[key1]?.files.map((entry) => entry.id)).toEqual([file.id])
  })

  it("keeps a file off when a load that read it before it came off lands after", async () => {
    const { attachments, upload, answered, hold, holdAnswer } = browser()
    const { file } = await upload("bob", inv1)
    await attachments.load("invoice", ["inv-1"])
    const detachHeld = hold("detach")
    const detaching = attachments.detach({ ...inv1, fileId: file.id })
    await tick()
    // The load starts while the detach is under way and reads the file before it comes off; its answer arrives after.
    const answerHeld = holdAnswer("listFiles")
    const loading = attachments.load("invoice", ["inv-1"])
    await until(() => expect(answered.filter((name) => name === "listFiles")).toHaveLength(2))
    detachHeld()
    await detaching
    answerHeld()
    await loading
    await tick(10)
    expect(attachments.store.getSnapshot().subjects[key1]?.files).toEqual([])
  })

  it("takes a file that's gone already for removed, such as in another tab", async () => {
    const { attachments, api, as, upload } = browser()
    const { file } = await upload("bob", inv1)
    const own = await upload("bob", { owner: "user" })
    await attachments.load("invoice", ["inv-1"])
    await api.detach({ ...inv1, fileId: file.id }, as("bob"))
    await attachments.detach({ ...inv1, fileId: file.id })
    expect(attachments.store.getSnapshot().subjects[key1]?.files).toEqual([])
    await api.deleteFile({ fileId: own.file.id }, as("bob"))
    await attachments.deleteFile({ fileId: own.file.id })
    // One a record keeps isn't deleted, so that's still an error.
    const kept = await upload("bob", inv1)
    await expect(attachments.deleteFile({ fileId: kept.file.id })).rejects.toMatchObject({ code: "CONFLICT" })
  })

  it("makes links that download a file or preview an image, with or without a signature", async () => {
    const { file } = await browser().upload("bob", inv1)
    const url = file.url as string
    expect(fileUrl(url, { download: true })).toBe(`${url}?download=true`)
    expect(fileUrl(url, { width: 300 })).toBe(`${url}?width=300`)
    expect(fileUrl(url, {})).toBe(url)
    const signed = browser("bob", { secret })
    const { file: shared } = await signed.upload("bob", inv1)
    const response = await signed.request(fileUrl(shared.url as string, { download: true }))
    expect([response.status, response.headers.get("content-disposition")?.split(";")[0]]).toEqual([200, "attachment"])
  })

  it("reorders at once, and goes back when the server refuses", async () => {
    const { attachments, upload } = browser()
    const first = (await upload("bob", inv1)).file.id
    const second = (await upload("bob", inv1)).file.id
    await attachments.load("invoice", ["inv-1"])
    await attachments.reorder({ ...inv1, fileIds: [second, first] })
    expect(attachments.store.getSnapshot().subjects[key1]?.files.map((entry) => entry.id)).toEqual([second, first])
    await expect(attachments.reorder({ ...inv1, fileIds: [first] })).rejects.toMatchObject({ code: "CONFLICT" })
    expect(attachments.store.getSnapshot().subjects[key1]?.files.map((entry) => entry.id)).toEqual([second, first])
  })

  it("keeps a new order while it's saved, when a load lands meanwhile", async () => {
    const { attachments, upload, hold } = browser()
    const first = (await upload("bob", inv1)).file.id
    const second = (await upload("bob", inv1)).file.id
    await attachments.load("invoice", ["inv-1"])
    const order = () => attachments.store.getSnapshot().subjects[key1]?.files.map((entry) => [entry.id, entry.position])

    // The load goes out before the reorder, so its answer is dropped and it loads again, before the reorder is saved.
    const listHeld = hold("listFiles")
    const loading = attachments.load("invoice", ["inv-1"])
    await tick()
    const reorderHeld = hold("reorder")
    const reordering = attachments.reorder({ ...inv1, fileIds: [second, first] })
    listHeld()
    await loading
    expect(order()).toEqual([
      [second, 0],
      [first, 1]
    ])
    reorderHeld()
    await reordering
    await tick(10)
    expect(order()).toEqual([
      [second, 0],
      [first, 1]
    ])
  })

  it("sends a record's reorders one after another, so the last one asked for is the one kept", async () => {
    const { attachments, upload, requests, hold } = browser()
    const a = (await upload("bob", inv1)).file.id
    const b = (await upload("bob", inv1)).file.id
    const c = (await upload("bob", inv1)).file.id
    await attachments.load("invoice", ["inv-1"])
    const order = () => attachments.store.getSnapshot().subjects[key1]?.files.map((entry) => entry.id)
    const held = hold("reorder")
    const first = attachments.reorder({ ...inv1, fileIds: [b, a, c] })
    const second = attachments.reorder({ ...inv1, fileIds: [b, c, a] })
    await tick()
    expect(requests.filter((name) => name === "reorder")).toHaveLength(1)
    expect(order()).toEqual([b, c, a])
    held()
    await Promise.all([first, second])
    expect(requests.filter((name) => name === "reorder")).toHaveLength(2)
    await attachments.load("invoice", ["inv-1"])
    expect(order()).toEqual([b, c, a])
  })

  it("loads a record again for a client event, and drops an answer that went out before it", async () => {
    const { attachments, upload, requests, hold } = browser()
    await attachments.load("invoice", ["inv-1"])
    const release = hold("listFiles")
    const loading = attachments.load("invoice", ["inv-1"])
    await tick()
    await upload("bob", inv1)
    attachments.applyEvent({ id: "e1", type: "subject.changed", ...inv1 })
    attachments.applyEvent(null)
    release()
    await loading
    await tick(20)
    expect(attachments.store.getSnapshot().subjects[key1]?.files).toHaveLength(1)
    expect(requests.filter((name) => name === "listFiles").length).toBeGreaterThanOrEqual(3)
  })

  it("asks for a subject type's limits once while they're on their way, and again after that", async () => {
    const { attachments, requests } = browser()
    const [first, second] = await Promise.all([
      attachments.loadSettings("invoice"),
      attachments.loadSettings("invoice"),
      attachments.loadSettings()
    ])
    expect(first.maxFiles).toBe(3)
    expect(second).toEqual(first)
    expect(requests).toEqual(["getSettings", "getSettings"])

    await attachments.loadSettings("invoice")
    expect(requests).toHaveLength(3)
  })

  it("tells everyone who waits for limits that they failed, and asks again for the next", async () => {
    const { attachments, requests } = browser()
    const load = () => attachments.loadSettings("ticket" as "invoice")
    const failed = { status: "rejected", reason: { code: "INVALID_INPUT" } }
    expect(await Promise.allSettled([load(), load()])).toMatchObject([failed, failed])
    expect(requests).toEqual(["getSettings"])

    await expect(load()).rejects.toMatchObject({ code: "INVALID_INPUT" })
    expect(requests).toHaveLength(2)
  })

  it("asks for limits anew after a reset, even while the previous person's are on their way", async () => {
    const { attachments, requests, hold } = browser()
    const letGo = hold("getSettings")
    const previous = attachments.loadSettings("invoice")
    await until(() => expect(requests).toHaveLength(1))
    attachments.reset()
    const next = attachments.loadSettings("invoice")
    await expect(previous).rejects.toMatchObject({ code: "ABORTED" })
    // The previous call has ended, and the next person's is still the one to share.
    const joined = attachments.loadSettings("invoice")
    letGo()

    expect((await next).maxFiles).toBe(3)
    expect(await joined).toEqual(await next)
    expect(requests).toEqual(["getSettings", "getSettings"])
  })

  it("carries loads from a server render, and resets", async () => {
    const server = browser()
    await server.upload("bob", inv1)
    await server.attachments.load("invoice", ["inv-1"])
    await server.attachments.loadSettings("invoice")
    // Through JSON, as a server render sends it.
    // oxlint-disable-next-line unicorn/prefer-structured-clone
    const snapshot = JSON.parse(JSON.stringify(server.attachments.dehydrate()))
    const { attachments } = browser()
    attachments.hydrate(snapshot)
    expect(attachments.store.getSnapshot().subjects[key1]?.files[0]?.createdAt).toBeInstanceOf(Date)
    expect(attachments.store.getSnapshot().settings.invoice?.maxFiles).toBe(3)
    let resets = 0
    const stop = attachments.onReset(() => {
      resets += 1
    })
    attachments.reset()
    stop()
    attachments.reset()
    expect(resets).toBe(1)
    expect(attachments.store.getSnapshot()).toEqual({ subjects: {}, uploads: {}, settings: {} })
  })

  it("drops answers meant for the person before a reset, and never sends their loads", async () => {
    const { attachments, upload, requests, hold, send } = browser("cy")
    const { file } = await upload("bob", inv1)
    await attachments.load("invoice", ["inv-1"])

    const detachHeld = hold("detach")
    const detaching = attachments.detach({ ...inv1, fileId: file.id })
    const reorderHeld = hold("reorder")
    const reordering = attachments.reorder({ ...inv1, fileIds: [file.id] })
    const prepared = await attachments.prepareUpload(pick("late"), inv1)
    await send(prepared.upload, "late")
    const completeHeld = hold("completeUpload")
    // Called without a signal, as an engine of its own might, so reset() doesn't cancel it.
    const finishing = attachments.finishUpload(prepared)
    await tick()
    const loading = attachments.load("invoice", ["inv-2"])

    attachments.reset()
    detachHeld()
    reorderHeld()
    completeHeld()
    await expect(detaching).rejects.toMatchObject({ code: "ABORTED" })
    await expect(reordering).rejects.toMatchObject({ code: "ABORTED" })
    await expect(loading).rejects.toMatchObject({ code: "ABORTED" })
    expect(await finishing).toMatchObject({ id: prepared.file.id, status: "ready" })
    await tick(10)
    expect(attachments.store.getSnapshot().subjects).toEqual({})
    expect(requests.filter((name) => name === "listFiles")).toHaveLength(1)
  })

  it("ends an engine's prepare with a reset, though it has no signal of its own", async () => {
    const { attachments } = browser()
    const preparing = attachments.prepareUpload(pick("next"), inv1)
    attachments.reset()
    await expect(preparing).rejects.toMatchObject({ code: "ABORTED" })
  })

  it("deletes files, and takes a file on its own off the records it's on", async () => {
    const { attachments, count } = browser()
    const file = await attachments.upload(pick("mine"), { owner: "user" })
    await attachments.attach({ ...inv1, fileIds: [file.id] })
    expect(attachments.store.getSnapshot().subjects[key1]?.files.map((entry) => entry.id)).toEqual([file.id])
    await attachments.deleteFile({ fileId: file.id })
    expect(await count("attachments.file")).toBe(0)
    expect(attachments.store.getSnapshot().subjects[key1]?.files).toEqual([])
  })

  it("puts files that finish together in the server's order, whichever answer lands first", async () => {
    const { attachments, answered, holdAnswer, send } = browser()
    await attachments.load("invoice", ["inv-1"])
    const first = await attachments.prepareUpload(pick("a", "a.txt"), inv1)
    const second = await attachments.prepareUpload(pick("b", "b.txt"), inv1)
    await send(first.upload, "a")
    await send(second.upload, "b")
    const saved = () => answered.filter((name) => name === "completeUpload")
    // The first is saved first, but its answer arrives last.
    const firstHeld = holdAnswer("completeUpload")
    const finishingFirst = attachments.finishUpload(first)
    await until(() => expect(saved()).toHaveLength(1))
    const secondHeld = holdAnswer("completeUpload")
    const finishingSecond = attachments.finishUpload(second)
    await until(() => expect(saved()).toHaveLength(2))
    secondHeld()
    await finishingSecond
    firstHeld()
    await finishingFirst
    expect(attachments.store.getSnapshot().subjects[key1]?.files.map((entry) => [entry.id, entry.position])).toEqual([
      [first.file.id, 0],
      [second.file.id, 1]
    ])
  })

  it("loads a record again instead of adding a finished upload when the record changed meanwhile", async () => {
    const { attachments, upload, answered, holdAnswer, send } = browser()
    const kept = (await upload("bob", inv1)).file.id
    await attachments.load("invoice", ["inv-1"])
    const ids = () => attachments.store.getSnapshot().subjects[key1]?.files.map((entry) => entry.id)
    const prepared = await attachments.prepareUpload(pick("late", "late.txt"), inv1)
    await send(prepared.upload, "late")
    // The upload is saved, but its answer arrives only after a load shows the file and it's taken off again.
    const answerHeld = holdAnswer("completeUpload")
    const finishing = attachments.finishUpload(prepared)
    await until(() => expect(answered).toContain("completeUpload"))
    await attachments.load("invoice", ["inv-1"])
    expect(ids()).toEqual([kept, prepared.file.id])
    await attachments.detach({ ...inv1, fileId: prepared.file.id })
    answerHeld()
    await finishing
    expect(ids()).toEqual([kept])
  })

  it("keeps a reorder under way when an upload finishes meanwhile, with the new file after", async () => {
    const { attachments, upload, hold } = browser()
    const a = (await upload("bob", inv1)).file.id
    const b = (await upload("bob", inv1)).file.id
    await attachments.load("invoice", ["inv-1"])
    const ids = () => attachments.store.getSnapshot().subjects[key1]?.files.map((entry) => entry.id)
    const reorderHeld = hold("reorder")
    const reordering = attachments.reorder({ ...inv1, fileIds: [b, a] })
    const c = await attachments.upload(pick("c", "c.txt"), inv1)
    expect(ids()).toEqual([b, a, c.id])
    reorderHeld()
    await expect(reordering).rejects.toMatchObject({ code: "CONFLICT" })
    // The server refused the order, since the record had three files by then, so its own order shows.
    expect(ids()).toEqual([a, b, c.id])
  })
})
