import type { BetterAppsClient } from "better-apps/client"
import { expect, it, vi } from "vite-plus/test"
import { createCommentsRepository } from "./query"

it("batches counts by subject type and distinguishes hidden and empty records", async () => {
  const client = {
    $call: vi
      .fn<BetterAppsClient["$call"]>()
      .mockResolvedValue({ counts: { hidden: null, empty: { open: 0, resolved: 0 } } })
  }
  const { threadCounts } = createCommentsRepository().endpoints
  const result = await Promise.all(
    ["empty", "hidden", "empty"].map((subjectId) => threadCounts.run(client, { subjectType: "page", subjectId }))
  )
  expect(result).toEqual([{ open: 0, resolved: 0 }, null, { open: 0, resolved: 0 }])
  expect(client.$call).toHaveBeenCalledTimes(1)
  expect(client.$call.mock.calls[0]?.[2]).toEqual({ subjectType: "page", subjectIds: ["empty", "hidden"] })
})

it("reports when deleting the last comment removes its thread", async () => {
  const result = {
    comment: {
      id: "c",
      threadId: "t",
      text: "",
      createdAt: "2026-10-10T00:00:00.000Z",
      editedAt: null,
      deletedAt: "2026-10-11T00:00:00.000Z"
    },
    threadDeleted: true
  }
  const client = { $call: vi.fn<BetterAppsClient["$call"]>().mockResolvedValue(result) }
  expect(await createCommentsRepository().endpoints.deleteComment.run(client, { commentId: "c" })).toEqual({
    threadDeleted: true,
    comment: {
      ...result.comment,
      createdAt: new Date(result.comment.createdAt),
      deletedAt: new Date(result.comment.deletedAt)
    }
  })
})

it("keeps counts for two different subject types separate even when their IDs match", async () => {
  const client = {
    $call: vi
      .fn<BetterAppsClient["$call"]>()
      .mockResolvedValueOnce({ counts: { one: null } })
      .mockResolvedValueOnce({ counts: { one: { open: 1, resolved: 2 } } })
  }
  const { threadCounts } = createCommentsRepository().endpoints
  const results = await Promise.all(
    ["page", "invoice"].map((subjectType) => threadCounts.run(client, { subjectType, subjectId: "one" }))
  )
  expect(results).toEqual([null, { open: 1, resolved: 2 }])
  expect(client.$call).toHaveBeenCalledTimes(2)
})
