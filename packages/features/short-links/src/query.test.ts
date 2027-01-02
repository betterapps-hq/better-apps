import { queryClientFor } from "@better-apps/query"
import type { BetterAppsClient } from "better-apps/client"
import { BetterAppsClientError } from "better-apps/client"
import { expect, expectTypeOf, it, vi } from "vite-plus/test"
import { browser } from "../test/browser"
import type { BrowserLinkInput, AppLinkSubjectType } from "./client"
import { createShortLinksRepository } from "./query"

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
  const { createLink } = createShortLinksRepository<typeof app>().endpoints
  expectTypeOf<Parameters<typeof createLink.run>[1]>().toEqualTypeOf<BrowserLinkInput<AppLinkSubjectType<typeof app>>>()
})
