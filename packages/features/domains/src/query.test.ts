import { queryClientFor, reload } from "@better-apps/query"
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

it("reconciles an already removed domain when another viewer deleted it first", async () => {
  const { client } = browser()
  const { listDomains, addDomain, removeDomain } = createDomainsRepository().endpoints
  const { domain } = await addDomain.run(client, { kind: "subdomain", label: "removed" })
  await listDomains.run(client)
  await client.domains.remove({ domainId: domain.id })
  await removeDomain.run(client, { domainId: domain.id })
  expect((await listDomains.run(client)).domains).toEqual([])
})

it("keeps a newer change when the list refresh it overtook finishes late", async () => {
  const { client, hold } = browser()
  const { listDomains, addDomain } = createDomainsRepository().endpoints
  await listDomains.run(client)
  const release = hold("GET")
  const pending = reload(client, listDomains, undefined)
  const added = await addDomain.run(client, { kind: "subdomain", label: "new" }).finally(release)
  expect((await pending).domains).toEqual([added.domain])
  expect(queryClientFor(client).getQueryData(listDomains.key(undefined))).toMatchObject({ domains: [added.domain] })
})
