import { queryClientFor } from "@better-apps/query"
import { refresh } from "@better-apps/query"
import { BetterAppsClientError } from "better-apps/client"
import { expect, it, vi } from "vite-plus/test"
import { createWebhooksRepository } from "./query"

it("delivers a rotated secret directly to its caller without leaving a mutation record", async () => {
  const rotateSecret = vi.fn<(input: unknown) => Promise<unknown>>().mockResolvedValue({ secret: { value: "private" } })
  const client = { webhooks: { rotateSecret } }
  const { rotateDestinationSecret } = createWebhooksRepository().endpoints
  expect(await rotateDestinationSecret.run(client, { destinationId: "d" })).toEqual({ secret: { value: "private" } })
  expect(queryClientFor(client).getMutationCache().getAll()).toHaveLength(0)
  expect(queryClientFor(client).getQueryCache().getAll()).toHaveLength(0)
})

it("purges filtered organization lists after a permission refusal", async () => {
  const list = vi.fn<() => Promise<unknown>>().mockResolvedValue({ destinations: [{ id: "d" }], cursor: null })
  const client = { webhooks: { list } }
  const { listDestinations } = createWebhooksRepository().endpoints
  await listDestinations.run(client, { limit: 1 })
  await refresh(client, [["webhooks"]])
  list.mockRejectedValueOnce(new BetterAppsClientError("HTTP_ERROR", "", { status: 403 }))
  await expect(listDestinations.run(client, { limit: 2 })).rejects.toMatchObject({ status: 403 })
  expect(queryClientFor(client).getQueryData(listDestinations.key({ limit: 1 }))).toBeUndefined()
})

it("preserves filters when loading the next page from another repository instance", async () => {
  const list = vi
    .fn<(input: unknown) => Promise<unknown>>()
    .mockResolvedValueOnce({ destinations: [], cursor: "next" })
    .mockResolvedValueOnce({ destinations: [], cursor: null })
  const client = { webhooks: { list } }
  const { listDestinations } = createWebhooksRepository().endpoints
  await listDestinations.run(client, { limit: 3 })
  await createWebhooksRepository().endpoints.listDestinations.more(client, { limit: 3 })
  expect(list.mock.calls.map(([input]) => input)).toEqual([{ limit: 3 }, { limit: 3, cursor: "next" }])
  expect((await listDestinations.run(client, { limit: 3 })).pageParams).toEqual([null, "next"])
})

it("shares reordered filters and isolates different destination statuses", async () => {
  const list = vi.fn<() => Promise<unknown>>().mockResolvedValue({ destinations: [], cursor: null })
  const client = { webhooks: { list } }
  const { listDestinations } = createWebhooksRepository().endpoints
  await Promise.all([
    listDestinations.run(client, { status: ["paused"], direction: "asc" }),
    listDestinations.run(client, { direction: "asc", metadata: undefined, status: ["paused"] }),
    listDestinations.run(client, { status: ["enabled"], direction: "asc" })
  ])
  expect(list).toHaveBeenCalledTimes(2)
})
