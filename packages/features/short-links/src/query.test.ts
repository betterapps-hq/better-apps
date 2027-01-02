import { queryClientFor, reload } from "@better-apps/query"
import type { BetterAppsClient } from "better-apps/client"
import { BetterAppsClientError } from "better-apps/client"
import { expect, expectTypeOf, it, vi } from "vite-plus/test"
import { browser } from "../test/browser"
import type { BrowserLinkInput, AppLinkSubjectType } from "./query"
import { createShortLinksRepository } from "./query"
import { createShortLinksRepository as createReactRepository } from "./react"

it("keeps the public access decision separate from management lists", async () => {
  const client = {
    $call: vi
      .fn<BetterAppsClient["$call"]>()
      .mockResolvedValueOnce({ needsSignIn: true })
      .mockResolvedValue({ links: [], cursor: null })
  }
  const { needsSignIn, listLinks } = createShortLinksRepository().endpoints
  const record = { subjectType: "page", subjectId: "42" }
  await needsSignIn.run(client, record)
  await listLinks.run(client, { ...record, owner: "user" })
  await listLinks.run(client, { ...record, owner: "org" })
  expect(await needsSignIn.run(client, record)).toEqual({ needsSignIn: true })
  expect(client.$call).toHaveBeenCalledTimes(3)
})

it("removes related management lists after access loss but keeps public sign-in checks", async () => {
  const client = {
    $call: vi
      .fn<BetterAppsClient["$call"]>()
      .mockResolvedValueOnce({ needsSignIn: true })
      .mockResolvedValue({ links: [{ id: "private" }], cursor: null })
  }
  const { needsSignIn, listLinks } = createShortLinksRepository().endpoints
  const subject = { subjectType: "page", subjectId: "42" }
  await needsSignIn.run(client, subject)
  await listLinks.run(client, { owner: "org" })
  client.$call.mockRejectedValueOnce(new BetterAppsClientError("HTTP_ERROR", "", { status: 403 }))
  await expect(listLinks.run(client, {})).rejects.toMatchObject({ status: 403 })
  expect(queryClientFor(client).getQueryData(listLinks.key({ owner: "org" }))).toBeUndefined()
  expect(await needsSignIn.run(client, subject)).toEqual({ needsSignIn: true })
  expect(client.$call).toHaveBeenCalledTimes(3)
})

it("uses the app's link subjects and sign-in rules for the create operation", () => {
  const { app } = browser()
  const { views } = createReactRepository<typeof app>()
  expectTypeOf<NonNullable<Parameters<typeof views.useLinks>[0]>["subjectType"]>().toEqualTypeOf<
    AppLinkSubjectType<typeof app> | undefined
  >()
  const { createLink } = createShortLinksRepository<typeof app>().endpoints
  expectTypeOf<Parameters<typeof createLink.run>[1]>().toEqualTypeOf<BrowserLinkInput<AppLinkSubjectType<typeof app>>>()
})

it("retains management results when the next page is temporarily unavailable", async () => {
  const client = {
    $call: vi
      .fn<BetterAppsClient["$call"]>()
      .mockResolvedValueOnce({ links: [{ id: "one" }], cursor: "next" })
      .mockRejectedValueOnce(new BetterAppsClientError("HTTP_ERROR", "", { status: 503 }))
  }
  const { listLinks } = createShortLinksRepository().endpoints
  const first = await listLinks.run(client, {})
  await expect(listLinks.more(client, {})).rejects.toMatchObject({ status: 503 })
  expect(queryClientFor(client).getQueryData(listLinks.key({}))).toEqual(first)
})

it("loads the first page on a cold reload, bypasses fresh data and aborts on reset", async () => {
  const { client, hold, requests } = browser()
  const repository = createShortLinksRepository()
  const { listLinks } = repository.endpoints
  const page = await reload(client, listLinks, {})
  expect(page.pages).toHaveLength(1)
  await reload(client, listLinks, {})
  const release = hold("GET")
  const waiting = reload(client, listLinks, {})
  repository.reset(client)
  release()
  await expect(waiting).rejects.toMatchObject({ code: "ABORTED" })
  expect(requests).toHaveLength(3)
  expect(queryClientFor(client).getQueryData(listLinks.key({}))).toBeUndefined()
})
