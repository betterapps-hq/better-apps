import type { CdnManagementClient } from "@azure/arm-cdn"
import { expect, it, vi } from "vite-plus/test"
import { frontDoor } from "./domains.js"

const hostname = "invoices.example.org"
const pending = { id: "domain", hostName: hostname, validationProperties: { validationToken: "token" } }
const approved = { ...pending, domainValidationState: "Approved", deploymentStatus: "Succeeded" }
const missing = { statusCode: 404 }
function setup() {
  const remove = vi.fn<() => { pollUntilDone: () => Promise<unknown> }>(() => ({
    pollUntilDone: async () => undefined
  }))
  const domains = {
    get: vi.fn<() => Promise<unknown>>().mockRejectedValue(missing),
    create: vi.fn<() => { pollUntilDone: () => Promise<unknown> }>(() => ({ pollUntilDone: async () => pending })),
    refreshValidationToken: vi.fn<() => { pollUntilDone: () => Promise<unknown> }>(() => ({
      pollUntilDone: async () => undefined
    })),
    delete: remove
  }
  const routes = {
    get: vi.fn<() => Promise<unknown>>().mockRejectedValue(missing),
    create: vi.fn<() => { pollUntilDone: () => Promise<unknown> }>(() => ({
      pollUntilDone: async () => ({ deploymentStatus: "Succeeded" })
    })),
    delete: vi.fn<() => { pollUntilDone: () => Promise<unknown> }>(() => ({ pollUntilDone: async () => undefined }))
  }
  const provider = frontDoor({ afdCustomDomains: domains, routes } as unknown as CdnManagementClient, {
    group: "g",
    profile: "profile",
    endpoint: "endpoint",
    target: "edge.azurefd.net",
    originGroupId: "origin"
  })
  return { provider, domains, routes }
}

it("waits for validation before publishing a route, then checks its certificate", async () => {
  const { provider, domains, routes } = setup()
  expect(provider.routing(hostname)).toMatchObject([{ type: "CNAME", value: "edge.azurefd.net" }])
  const { id, records } = await provider.create(hostname)
  expect(records).toMatchObject([{ name: "_dnsauth." + hostname, value: "token" }])
  expect(routes.create).not.toHaveBeenCalled()
  domains.get.mockResolvedValue(approved)
  expect(await provider.refresh(id)).toMatchObject({ status: "active", certificate: "active" })
  expect(routes.create).toHaveBeenCalledOnce()
  routes.get.mockResolvedValue({
    customDomains: [{ id: "domain" }],
    originGroup: { id: "origin" },
    deploymentStatus: "Succeeded"
  })
  expect((await provider.create(hostname)).id).toBe(id)
  expect(domains.create).toHaveBeenCalledOnce()
  expect(routes.create).toHaveBeenCalledOnce()
  domains.get.mockResolvedValue({ ...approved, domainValidationState: "PendingRevalidation" })
  expect(await provider.get(id)).toMatchObject({ status: "active", certificate: "stalled" })
  domains.get.mockResolvedValue({ ...approved, domainValidationState: "TimedOut" })
  expect(await provider.get(id)).toMatchObject({ status: "moved" })
  domains.get.mockResolvedValue({ ...approved, domainValidationState: "Rejected" })
  expect(await provider.get(id)).toMatchObject({ status: "blocked", certificate: "failed" })
  await provider.remove(id)
  expect(routes.delete).toHaveBeenCalledOnce()
  expect(domains.delete).toHaveBeenCalledOnce()
})
it("leaves foreign routes alone and distinguishes missing domains from denied access", async () => {
  const { provider, domains, routes } = setup()
  expect(await provider.get("missing")).toBeNull()
  await provider.remove("missing")
  domains.get.mockResolvedValue(approved)
  await expect(provider.create("other.example.org")).rejects.toThrow("different hostname")
  routes.get.mockResolvedValue({ customDomains: [{ id: "another" }] })
  await expect(provider.remove("conflict")).rejects.toThrow("another domain")
  expect(domains.delete).not.toHaveBeenCalled()
  expect(routes.delete).not.toHaveBeenCalled()
  domains.get.mockRejectedValue({ statusCode: 403 })
  await expect(provider.get("blocked")).rejects.toMatchObject({ statusCode: 403 })
})
