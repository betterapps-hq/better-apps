import { queryClientFor, resetSession } from "@better-apps/query"
import { BetterAppsClientError } from "better-apps/client"
import type { BetterAppsClient } from "better-apps/client"
import { expect, expectTypeOf, it, vi } from "vite-plus/test"
import { inv1 } from "../test/app"
import { browser, pick } from "../test/browser"
import { createAttachmentsClient } from "./client"
import { createAttachmentsRepository as defineRepository } from "./query"
import { createAttachmentsRepository } from "./react"

it("batches files by subject type and distinguishes hidden and empty records", async () => {
  const client = { $call: vi.fn<BetterAppsClient["$call"]>().mockResolvedValue({ files: { hidden: null, empty: [] } }) }
  const react = createAttachmentsRepository().endpoints
  const headless = defineRepository().endpoints
  const result = await Promise.all([
    react.attachmentFiles.run(client, { subjectType: "page", subjectId: "empty" }),
    headless.attachmentFiles.run(client, { subjectType: "page", subjectId: "hidden" }),
    headless.attachmentFiles.run(client, { subjectType: "page", subjectId: "empty" })
  ])
  expect(result).toEqual([[], null, []])
  expect(client.$call).toHaveBeenCalledTimes(1)
  expect(client.$call.mock.calls[0]?.[2]).toEqual({ subjectType: "page", subjectIds: ["empty", "hidden"] })
})

it("shares upload completion and removal with typed subject queries", async () => {
  const { app, client, attachments } = browser()
  const { views, useAttachmentFiles, endpoints } = createAttachmentsRepository<typeof app>()
  expectTypeOf<Parameters<typeof views.useAttachments>[0]["subjectType"]>().toEqualTypeOf<
    Parameters<typeof client.attachments.listFiles>[0]["subjectType"]
  >()
  expectTypeOf<Parameters<typeof useAttachmentFiles>[0]["subjectType"]>().toEqualTypeOf<
    Parameters<typeof client.attachments.listFiles>[0]["subjectType"]
  >()
  expect(await endpoints.attachmentFiles.run(client, inv1)).toEqual([])
  const file = await attachments.upload(pick("hello"), inv1)
  expect(await endpoints.attachmentFiles.run(client, inv1)).toMatchObject([{ id: file.id }])
  await endpoints.removeAttachment.run(client, { ...inv1, fileId: file.id })
  expect(await endpoints.attachmentFiles.run(client, inv1)).toEqual([])
})

it("shares the request across the upload workflow and the repository", async () => {
  const { client, attachments, requests } = browser()
  const { attachmentFiles } = createAttachmentsRepository().endpoints
  await Promise.all([attachments.load(inv1.subjectType, [inv1.subjectId]), attachmentFiles.run(client, inv1)])
  expect(requests).toEqual(["listFiles"])
})

it("keeps independent subjects after a record denial but clears them on sign-out", async () => {
  const client = { $call: vi.fn<BetterAppsClient["$call"]>().mockResolvedValue({ files: { visible: [] } }) }
  const { attachmentFiles } = defineRepository().endpoints
  const visible = { subjectType: "invoice", subjectId: "visible" }
  await attachmentFiles.run(client, visible)
  for (const status of [403, 401]) {
    client.$call.mockRejectedValueOnce(new BetterAppsClientError("HTTP_ERROR", "", { status }))
    await expect(attachmentFiles.run(client, inv1)).rejects.toMatchObject({ status })
    expect(queryClientFor(client).getQueryData(attachmentFiles.key(visible))).toEqual(status === 403 ? [] : undefined)
  }
})

it.each(["repository", "session"])("cancels queued reorders when the %s resets", async (scope) => {
  const { client, attachments, requests, hold } = browser()
  const release = hold("reorder")
  const first = attachments.reorder({ ...inv1, fileIds: ["a", "b"] })
  const second = attachments.reorder({ ...inv1, fileIds: ["b", "a"] })
  const results = Promise.allSettled([first, second])
  await vi.waitFor(() => expect(requests).toContain("reorder"))
  if (scope === "repository") {
    defineRepository().reset(client)
  } else {
    resetSession(client)
  }
  release()
  expect(await results).toMatchObject([{ status: "rejected" }, { status: "rejected" }])
  expect(requests.filter((name) => name === "reorder")).toHaveLength(1)
  const active = createAttachmentsClient(client)
  await active.load("invoice", [inv1.subjectId])
  expect(await defineRepository().endpoints.attachmentFiles.run(client, inv1)).toEqual([])
  expect(requests.filter((name) => name === "listFiles")).toHaveLength(1)
})

it("routes typed attachment writes through the upload client and preserves ordering", async () => {
  const { app, client, attachments, requests } = browser()
  expectTypeOf<Parameters<typeof attachments.reorder>>().toEqualTypeOf<
    [Parameters<typeof client.attachments.reorder>[0]]
  >()
  const { endpoints, useReorderAttachments } = createAttachmentsRepository<typeof app>()
  type Reorder = Parameters<ReturnType<typeof useReorderAttachments>["mutateAsync"]>[0]
  expectTypeOf<Reorder["subjectType"]>().toEqualTypeOf<
    Parameters<typeof client.attachments.reorder>[0]["subjectType"]
  >()
  expectTypeOf<Reorder>().toEqualTypeOf<Parameters<typeof endpoints.reorderAttachments.run>[1]>()
  await endpoints.attachmentFiles.run(client, inv1)
  const first = await attachments.upload(pick("first"), { subjectType: "invoice" })
  const second = await attachments.upload(pick("second"), { subjectType: "invoice" })
  const added = await endpoints.attachFiles.run(client, { ...inv1, fileIds: [first.id, second.id] })
  expect(added.map((file) => file.id)).toEqual([first.id, second.id])
  await endpoints.reorderAttachments.run(client, { ...inv1, fileIds: [second.id, first.id] })
  const list = async () => (await endpoints.attachmentFiles.run(client, inv1))?.map((file) => file.id)
  expect(await list()).toEqual([second.id, first.id])
  await expect(endpoints.deleteFile.run(client, { fileId: second.id })).rejects.toMatchObject({ code: "CONFLICT" })
  expect(await list()).toEqual([second.id, first.id])
  await endpoints.removeAttachment.run(client, { ...inv1, fileId: second.id })
  expect(await list()).toEqual([first.id])
  expect(requests.filter((name) => ["attach", "reorder", "deleteFile", "detach"].includes(name))).toEqual([
    "attach",
    "reorder",
    "deleteFile",
    "detach"
  ])
})

it("renews signed URLs using the earliest expiry across loaded pages", async () => {
  const { attachmentFiles, file, ownFiles } = defineRepository().endpoints
  expect(attachmentFiles.refetchInterval?.(null)).toBe(false)
  expect(file.refetchInterval?.(undefined)).toBe(false)
  expect(ownFiles.refetchInterval?.(undefined)).toBe(false)
  const { client, attachments } = browser()
  const uploaded = await attachments.upload(pick("draft"), { owner: "user" })
  const { file: record } = await file.run(client, { fileId: uploaded.id })
  const now = Date.now()
  const rows = (expires: number) => ({
    files: [{ ...record, urlExpiresAt: new Date(expires).toISOString() }],
    cursor: null
  })
  const pages = [rows(now + 600_000), rows(now + 30_000)]
  expect(ownFiles.refetchInterval?.({ pages, pageParams: [null, "next"] })).toBe(10_000)
})
