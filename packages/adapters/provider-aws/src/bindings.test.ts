import { createHash } from "node:crypto"
import type { ACMClient } from "@aws-sdk/client-acm"
import type { CloudFrontClient } from "@aws-sdk/client-cloudfront"
import type { S3Client } from "@aws-sdk/client-s3"
import { afterEach, expect, it, vi } from "vite-plus/test"
import { cloudFront } from "./domains.js"
import { aws } from "./index.js"
import { s3Storage } from "./storage.js"

const mock = () => vi.fn<(command: { input: object }) => Promise<unknown>>()
afterEach(() => vi.unstubAllEnvs())

it("binds managed services only when requested", async () => {
  const provider = aws({ region: "eu-west-1" })
  for (const key of [
    "DISTRIBUTION",
    "CONNECTION_GROUP",
    "TARGET",
    "BUCKET",
    "CACHE_PASSWORD",
    "CACHE_USER",
    "CACHE",
    "REALTIME",
    "EVENTS",
    "WEBHOOK_KEY",
    "ORIGIN"
  ]) {
    vi.stubEnv("BETTER_APPS_" + key, "example.org")
  }
  expect(provider.binding("storage")).toMatchObject({ id: "s3" })
  expect(provider.binding("dns")).toHaveProperty("resolve")
  expect(provider.binding("hostnames")).toHaveProperty("routing")
  expect(provider.binding("webhookKey")).toBe("example.org")
  expect(provider.binding("rooms")).toHaveProperty("createRooms")
  expect(await provider.handle?.(new Request("https://app.test/_better-apps/presence"))).toMatchObject({ status: 403 })
  expect(provider.handle?.(new Request("https://app.test/other"))).toBeUndefined()
})
it("streams attachments, preserves range offsets and checks etags", async () => {
  const send = mock()
  const storage = s3Storage({ send } as unknown as S3Client, "files")
  const metadata = { ContentType: "text/plain", ContentLength: 4, LastModified: new Date(), ETag: '"rev"' }
  send.mockResolvedValue(metadata)
  for (const input of [new ArrayBuffer(4), "text", new Blob(["text"]).stream()]) {
    expect(await storage.put("file", input, { contentType: "text/plain", size: 4 })).toMatchObject({
      size: 4,
      etag: "rev"
    })
  }
  expect(await storage.head("file")).toMatchObject({ key: "file", contentType: "text/plain" })
  const Body = { transformToWebStream: () => new Blob(["text"]).stream() }
  send.mockResolvedValueOnce({ ...metadata, Body, ContentRange: "bytes 3-6/7" })
  expect(await storage.get("file", { range: { offset: 3, length: 4 }, etagMatches: "rev" })).toMatchObject({
    size: 7,
    range: { offset: 3, length: 4 }
  })
  expect(send.mock.lastCall![0].input).toMatchObject({ Range: "bytes=3-6", IfMatch: '"rev"' })
  send.mockRejectedValueOnce({ $metadata: { httpStatusCode: 412 } })
  expect(await storage.get("file", { etagMatches: "old" })).not.toHaveProperty("body")
  send.mockRejectedValueOnce({ $metadata: { httpStatusCode: 404 } })
  expect(await storage.get("absent")).toBeNull()
  send.mockResolvedValueOnce({ ...metadata, Body })
  expect(await storage.get("file")).toHaveProperty("body")
  await expect(storage.get("file", { range: { suffix: 3 } })).rejects.toThrow("incomplete")
  send.mockResolvedValueOnce({ Errors: [{}] })
  await expect(storage.delete(["one"])).rejects.toThrow("delete")
})
it("provisions a customer domain, verifies its certificate and requires ownership before removal", async () => {
  const send = mock()
  const hostname = "docs.example.org"
  const cert = mock().mockResolvedValue({ Certificate: { Status: "ISSUED", SubjectAlternativeNames: [hostname] } })
  const adapter = cloudFront(
    { send } as unknown as CloudFrontClient,
    { send: cert } as unknown as ACMClient,
    "dist",
    "group",
    "edge.example.org"
  )
  const tenant = {
    Name:
      "btap-" +
      createHash("sha256")
        .update("dist/" + hostname)
        .digest("hex")
        .slice(0, 32),
    Id: "tenant",
    DistributionId: "dist",
    ConnectionGroupId: "group",
    Domains: [{ Domain: hostname, Status: "active" }],
    Enabled: true,
    Status: "Deployed"
  }
  const response = { DistributionTenant: tenant, ETag: "rev" }
  const missing = Object.assign(new Error(), { name: "EntityNotFound" })
  const issued = { ManagedCertificateDetails: { CertificateArn: "arn", CertificateStatus: "issued" } }
  expect(adapter.routing(hostname)).toMatchObject([{ name: hostname, value: "edge.example.org" }])
  send
    .mockRejectedValueOnce(missing)
    .mockResolvedValueOnce(response)
    .mockResolvedValueOnce(issued)
    .mockResolvedValueOnce({})
  expect(await adapter.create(hostname)).toMatchObject({ status: "pending" })
  expect(send.mock.calls[1][0].input).toHaveProperty("Tags.Items.0.Value", "dist")
  expect(send.mock.lastCall![0].input).toMatchObject({
    Customizations: { Certificate: { Arn: "arn" } },
    IfMatch: "rev"
  })
  send
    .mockResolvedValueOnce({
      ...response,
      DistributionTenant: { ...tenant, Customizations: { Certificate: { Arn: "arn" } } }
    })
    .mockResolvedValueOnce(issued)
  expect(await adapter.get("tenant")).toMatchObject({ status: "active" })
  send
    .mockResolvedValueOnce(response)
    .mockResolvedValueOnce({ ManagedCertificateDetails: { CertificateStatus: "failed" } })
    .mockResolvedValueOnce({})
  await adapter.refresh("tenant")
  expect(send.mock.lastCall![0].input).toHaveProperty("ManagedCertificateRequest")
  send.mockResolvedValueOnce({ ...response, DistributionTenant: { ...tenant, ConnectionGroupId: "other" } })
  await expect(adapter.remove("tenant")).rejects.toThrow("outside")
  send.mockResolvedValueOnce(response).mockResolvedValueOnce({})
  await expect(adapter.remove("tenant")).rejects.toThrow("disabling")
  send
    .mockResolvedValueOnce({ ...response, DistributionTenant: { ...tenant, Enabled: false } })
    .mockResolvedValueOnce({})
  await adapter.remove("tenant")
  expect(send.mock.lastCall![0].input).toEqual({ Id: "tenant", IfMatch: "rev" })
  send.mockRejectedValueOnce(missing)
  expect(await adapter.get("tenant")).toBeNull()
})
