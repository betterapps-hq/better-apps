import { queryClientFor } from "@better-apps/query"
import { BetterAppsClientError } from "better-apps/client"
import type { BetterAppsClient } from "better-apps/client"
import { expect, it, vi } from "vite-plus/test"
import { createWorkflowsClient } from "./client"
import { createWorkflowsRepository } from "./query"

it("shares the statusMany POST as a read and distinguishes flows", async () => {
  const client = { $call: vi.fn<BetterAppsClient["$call"]>().mockResolvedValue({ statuses: [] }) }
  const { runStatuses } = createWorkflowsRepository().endpoints
  const record = { subjectType: "design", subjectId: "page", flow: "review" }
  await Promise.all(
    ["review", "review", "publish"].map((flow) => runStatuses.run(client, { records: [{ ...record, flow }] }))
  )
  expect(client.$call).toHaveBeenCalledTimes(2)
  expect(client.$call.mock.calls[0]?.[1]).toBe("statusMany")
})

it("shares the inbox count between headless and workflow consumers", async () => {
  const inboxCount = vi.fn<() => Promise<{ count: number }>>(async () => ({ count: 4 }))
  const client = { workflows: { inboxCount } }
  const workflows = createWorkflowsClient(client as unknown as BetterAppsClient)
  const count = createWorkflowsRepository().endpoints.inboxCount
  await Promise.all([workflows.load("inboxCount", undefined), count.run(client, undefined)])
  expect(inboxCount).toHaveBeenCalledTimes(1)
  expect(workflows.find("inboxCount", undefined)?.data).toBe(4)
})

it("stops a latest-runs scan when the server cycles between cursors", async () => {
  const list = vi
    .fn<() => Promise<{ runs: never[]; cursor: string }>>()
    .mockResolvedValueOnce({ runs: [], cursor: "a" })
    .mockResolvedValueOnce({ runs: [], cursor: "b" })
    .mockResolvedValueOnce({ runs: [], cursor: "a" })
    .mockRejectedValue(new Error("Requested a page twice"))
  const { listRuns } = createWorkflowsRepository().endpoints
  await expect(listRuns.run({ workflows: { list } }, { latest: true })).rejects.toThrow(/cursor/i)
  expect(list).toHaveBeenCalledTimes(3)
})

it("keeps preview credentials out of both caches even when a workflow handles other writes", async () => {
  const result = { steps: [], state: "approved" }
  const client = { $call: vi.fn<BetterAppsClient["$call"]>().mockResolvedValue(result) }
  const { previewRun } = createWorkflowsRepository().endpoints
  const input = { subjectType: "design", subjectId: "page", flow: "review" }
  expect(await previewRun.run(client, input)).toEqual(result)
  expect(client.$call).toHaveBeenCalledWith(
    "workflows",
    "preview",
    input,
    expect.objectContaining({ signal: expect.any(AbortSignal) })
  )
  expect(queryClientFor(client).getQueryCache().getAll()).toHaveLength(0)
  expect(queryClientFor(client).getMutationCache().getAll()).toHaveLength(0)
})

it("keeps the inbox count when a different run was deleted", async () => {
  const client = {
    workflows: {
      inboxCount: async () => ({ count: 4 }),
      get: async () => {
        throw new BetterAppsClientError("NOT_FOUND", "gone", { status: 404 })
      }
    }
  }
  const { inboxCount, run } = createWorkflowsRepository().endpoints
  await inboxCount.run(client)
  await expect(run.run(client, { runId: "missing" })).rejects.toMatchObject({ status: 404 })
  expect(queryClientFor(client).getQueryData(inboxCount.key(undefined))).toBe(4)
})
