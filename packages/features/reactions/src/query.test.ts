import type { BetterAppsClient } from "better-apps/client"
import { expect, expectTypeOf, it, vi } from "vite-plus/test"
import { browser } from "../test/browser"
import { createReactionsRepository } from "./query"

it("batches reactions by subject type and distinguishes hidden and empty records", async () => {
  const client = {
    $call: vi.fn<BetterAppsClient["$call"]>().mockResolvedValue({ reactions: { hidden: null, empty: [] } })
  }
  const { listReactions } = createReactionsRepository().endpoints
  const result = await Promise.all(
    ["empty", "hidden", "empty"].map((subjectId) => listReactions.run(client, { subjectType: "page", subjectId }))
  )
  expect(result).toEqual([[], null, []])
  expect(client.$call).toHaveBeenCalledTimes(1)
  expect(client.$call.mock.calls[0]?.[2]).toEqual({ subjectType: "page", subjectIds: ["empty", "hidden"] })
})

it("refreshes the current viewer's summary after adding a reaction and removing it through the workflow", async () => {
  const { client, reactions } = browser()
  const { listReactions, addReaction } = createReactionsRepository().endpoints
  const record = { subjectType: "invoice", subjectId: "inv-1" } as const
  const target = { ...record, emoji: "👍" } as const
  expect(await listReactions.run(client, record)).toEqual([])
  await addReaction.run(client, target)
  expect(await listReactions.run(client, record)).toMatchObject([{ emoji: target.emoji }])
  await reactions.unreact(target)
  expect(await listReactions.run(client, record)).toEqual([])
})

it("shares one batch across a workflow and a repository read", async () => {
  const { client, reactions, requests } = browser()
  const { listReactions } = createReactionsRepository().endpoints
  const record = { subjectType: "invoice", subjectId: "inv-1" } as const
  await Promise.all([reactions.load(record.subjectType, [record.subjectId]), listReactions.run(client, record)])
  expect(requests.filter((name) => name === "listReactions")).toHaveLength(1)
})

it("uses the configured subjects and emoji for reactor lists", () => {
  const { app, client } = browser()
  const { listReactors } = createReactionsRepository<typeof app>().endpoints
  type Input = Parameters<typeof client.reactions.listReactors>[0]
  expectTypeOf<Parameters<typeof listReactors.run>[1]>().toEqualTypeOf<Omit<Input, "cursor">>()
})

it("dispatches each moderator action with its own filter and stops after the last removal page", async () => {
  const client = { $call: vi.fn<BetterAppsClient["$call"]>().mockResolvedValue({ removed: 0, done: true }) }
  const actions = createReactionsRepository().endpoints
  const record = { subjectType: "invoice", subjectId: "one" }
  await actions.clearReactions.run(client, record)
  await actions.clearEmojiReactions.run(client, { ...record, emoji: "👍" })
  await actions.clearUserReactions.run(client, { ...record, userId: "ada" })
  await actions.removeUserReaction.run(client, { ...record, userId: "ada", emoji: "👍" })
  expect(client.$call.mock.calls.map(([, action, input]) => [action, input])).toEqual([
    ["removeReactions", record],
    ["removeEmojiReactions", { ...record, emoji: "👍" }],
    ["removeUserReactions", { ...record, userId: "ada" }],
    ["removeReaction", { ...record, userId: "ada", emoji: "👍" }]
  ])
})
