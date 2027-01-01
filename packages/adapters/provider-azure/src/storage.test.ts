import { expect, it, vi } from "vite-plus/test"
import { blobStorage } from "./storage.js"

const key = "invoices/test 1.pdf"
const headers = {
  "content-type": "application/pdf",
  "last-modified": "Thu, 01 Jan 2026 00:00:00 GMT",
  etag: '"version"',
  "content-length": "8"
}
const meta = () => new Response(null, { headers })
const request = () => vi.fn<typeof fetch>()
const adapter = (send: typeof fetch) => blobStorage("company", "docs", async () => "token", send)

it("uploads streams without putting credentials in URLs, preserves metadata and deletes idempotently", async () => {
  const send = request().mockResolvedValue(meta())
  const storage = adapter(send)
  for (const input of ["contents", new TextEncoder().encode("contents"), new Blob(["contents"]).stream()]) {
    const result = await storage.put(key, input, { size: 8, contentType: "application/pdf" })
    expect(result).toMatchObject({ key, size: 8, etag: "version", contentType: "application/pdf" })
    const [url, init] = send.mock.lastCall!
    expect(url).toBe("https://company.blob.core.windows.net/docs/invoices/test%201.pdf")
    expect(init).toMatchObject({
      method: "PUT",
      redirect: "error",
      headers: { authorization: "Bearer token", "content-length": "8", "x-ms-blob-type": "BlockBlob" }
    })
    expect(await new Response(init?.body).text()).toBe("contents")
  }
  send.mockResolvedValueOnce(new Response(null, { status: 404 }))
  await storage.delete([key, "other"])
  expect(send.mock.lastCall?.[1]?.method).toBe("DELETE")
  expect(await storage.head(key)).toMatchObject({ size: 8, uploadedAt: new Date(headers["last-modified"]) })
})
it("pins suffix ranges to the probed version and returns no bytes on a failed precondition", async () => {
  const partial = () =>
    new Response("ts", { status: 206, headers: { ...headers, "content-range": "bytes 6-7/8", "content-length": "2" } })
  const send = request().mockResolvedValueOnce(meta()).mockResolvedValueOnce(partial())
  const storage = adapter(send)
  const object = await storage.get(key, { range: { suffix: 2 } })
  expect(object).toMatchObject({ size: 8, range: { offset: 6, length: 2 } })
  expect(send.mock.lastCall?.[1]?.headers).toMatchObject({ range: "bytes=6-", "if-match": '"version"' })
  expect(object && "body" in object && (await new Response(object.body).text())).toBe("ts")
  send.mockResolvedValueOnce(partial())
  await storage.get(key, { range: { offset: 6, length: 2 } })
  expect(send.mock.lastCall?.[1]?.headers).toMatchObject({ range: "bytes=6-7" })
  send.mockResolvedValueOnce(new Response(null, { status: 412 })).mockResolvedValueOnce(meta())
  expect(await storage.get(key, { etagMatches: "stale" })).not.toHaveProperty("body")
  expect(send.mock.calls.at(-2)?.[1]?.headers).toMatchObject({ "if-match": '"stale"' })
})
it("rejects traversal and malformed ranges and handles storage outages separately from missing files", async () => {
  const send = request()
  const storage = adapter(send)
  expect(() => blobStorage("bad.name", "docs", async () => "")).toThrow("Invalid")
  await expect(storage.head("../other")).rejects.toThrow("blob key")
  expect(send).not.toHaveBeenCalled()
  send.mockResolvedValue(new Response(null, { status: 404 }))
  expect(await storage.get(key)).toBeNull()
  expect(await storage.get(key, { range: { suffix: 5 } })).toBeNull()
  send.mockResolvedValueOnce(meta())
  await expect(storage.get(key, { range: { offset: 1 } })).rejects.toThrow("range")
  send.mockResolvedValueOnce(new Response("secret", { status: 503 }))
  await expect(storage.head(key)).rejects.toThrow(/^Azure Blob Storage returned HTTP 503\.$/)
})
