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
