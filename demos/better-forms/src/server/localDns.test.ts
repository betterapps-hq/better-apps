import { localHostnames } from "@better-apps/domains"
import { expect, it, vi } from "vite-plus/test"
import { localDns, publishRecords } from "./localDns"

const records = [
  { type: "TXT", name: "_check.example.com", value: "token", purpose: "ownership" },
  { type: "CNAME", name: "example.com", value: "customers.btap.app", purpose: "routing" }
]

function start(hostname: string) {
  const hostnames = localHostnames()
  const publish = vi.spyOn(hostnames.dns, "publish")
  return { hostnames, publish, domain: { id: "domain", hostname, records } as never }
}

it("publishes every record of a domain", () => {
  const { hostnames, publish, domain } = start("example.com")
  publishRecords(hostnames, domain)
  expect(publish.mock.calls.map(([, type]) => type)).toEqual(["TXT", "CNAME"])
})

it("leaves a domain that starts with “soon.” waiting", () => {
  const { hostnames, publish, domain } = start("soon.example.com")
  publishRecords(hostnames, domain)
  expect(publish.mock.calls.map(([, type]) => type)).toEqual(["TXT"])
})

it("publishes a domain’s records once it’s added", async () => {
  const { hostnames, publish, domain } = start("example.com")
  const added = localDns(hostnames, async () => [domain])["domain.added"]
  await added({ data: { domain: { id: "gone", orgId: "cafe" } } } as never)
  expect(publish).not.toHaveBeenCalled()
  await added({ data: { domain: { id: "domain", orgId: "cafe" } } } as never)
  expect(publish).toHaveBeenCalledTimes(2)
})
