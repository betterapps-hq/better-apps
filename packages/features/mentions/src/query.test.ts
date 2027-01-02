import { queryClientFor } from "@better-apps/query"
import { BetterAppsClientError } from "better-apps/client"
import type { BetterAppsClient } from "better-apps/client"
import { expect, it, vi } from "vite-plus/test"
import { createMentionsRepository } from "./query"

it("uses the server cursor without creating a separate query for the next page", async () => {
  const client = {
    $call: vi
      .fn<BetterAppsClient["$call"]>()
      .mockResolvedValueOnce({ mentions: [], cursor: "next" })
      .mockResolvedValueOnce({ mentions: [], cursor: null })
  }
  const { listMentions } = createMentionsRepository().endpoints
  const input = { limit: 1 }
  await listMentions.run(client, input)
  await Promise.all([listMentions.more(client, input), listMentions.more(client, input)])
  await listMentions.more(client, input)
  const result = await listMentions.run(client, input)
  expect(result.pageParams).toEqual([null, "next"])
  expect(client.$call.mock.calls[1]?.[2]).toEqual({ limit: 1, cursor: "next" })
  expect(client.$call).toHaveBeenCalledTimes(2)
  expect(queryClientFor(client).getQueryCache().getAll()).toHaveLength(1)
})

it("keeps the first page on an outage and removes every page on permission loss", async () => {
  const client = {
    $call: vi.fn<BetterAppsClient["$call"]>().mockResolvedValueOnce({ mentions: [{ id: "visible" }], cursor: "next" })
  }
  const { listMentions } = createMentionsRepository().endpoints
  const input = { limit: 1 }
  const first = await listMentions.run(client, input)
  for (const status of [503, 403]) {
    client.$call.mockRejectedValueOnce(new BetterAppsClientError("HTTP_ERROR", "", { status }))
    await expect(listMentions.more(client, input)).rejects.toMatchObject({ status })
    expect(queryClientFor(client).getQueryData(listMentions.key(input))).toEqual(status === 503 ? first : undefined)
  }
})

it("shares a pending first page across repository instances and keeps different limits separate", async () => {
  const client = { $call: vi.fn<BetterAppsClient["$call"]>().mockResolvedValue({ mentions: [], cursor: null }) }
  const load = (limit: number) => createMentionsRepository().endpoints.listMentions.run(client, { limit })
  await Promise.all([load(1), load(2), load(1)])
  expect(client.$call.mock.calls.map(([, , input]) => input)).toEqual([{ limit: 1 }, { limit: 2 }])
})
