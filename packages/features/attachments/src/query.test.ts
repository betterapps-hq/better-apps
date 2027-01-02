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
  const { attachmentFiles } = createAttachmentsRepository().endpoints
  const result = await Promise.all(
    ["empty", "hidden", "empty"].map((subjectId) => attachmentFiles.run(client, { subjectType: "page", subjectId }))
  )
  expect(result).toEqual([[], null, []])
  expect(client.$call).toHaveBeenCalledTimes(1)
  expect(client.$call.mock.calls[0]?.[2]).toEqual({ subjectType: "page", subjectIds: ["empty", "hidden"] })
})

it("shares upload completion and removal with typed subject queries", async () => {
  const { app, client, attachments } = browser()
  const { useAttachmentFiles, endpoints } = createAttachmentsRepository<typeof app>()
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
  const first = attachments.reorder(inv1, ["a", "b"])
  const second = attachments.reorder(inv1, ["b", "a"])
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
