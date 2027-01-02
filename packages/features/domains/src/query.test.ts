import { expect, it } from "vite-plus/test"
import { browser } from "../test/browser"
import { createDomainsRepository } from "./query"

it("shares the organization list and invalidates it on add and remove", async () => {
  const { client, requests } = browser()
  const { listDomains, addDomain, removeDomain } = createDomainsRepository().endpoints
  await Promise.all([listDomains.run(client), listDomains.run(client)])
  expect(requests).toHaveLength(1)
  const { domain } = await addDomain.run(client, { kind: "subdomain", label: "acme" })
  expect((await listDomains.run(client)).domains).toEqual([domain])
  await removeDomain.run(client, { domainId: domain.id })
  expect((await listDomains.run(client)).domains).toEqual([])
})
