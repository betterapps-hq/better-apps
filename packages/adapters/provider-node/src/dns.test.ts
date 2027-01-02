import { resolve4, resolve6, resolveCname, resolveTxt } from "node:dns/promises"
import { expect, it, vi } from "vite-plus/test"
import { nodeDns } from "./dns.js"
vi.mock("node:dns/promises", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:dns/promises")>()),
  resolve4: vi.fn<typeof resolve4>(),
  resolve6: vi.fn<typeof resolve6>(),
  resolveTxt: vi.fn<typeof resolveTxt>(),
  resolveCname: vi.fn<typeof resolveCname>()
}))

it("resolves multi-part records and propagates transient DNS failures", async () => {
  vi.mocked(resolveTxt).mockResolvedValue([["token", "1"]])
  vi.mocked(resolve4).mockRejectedValue(Object.assign(new Error(), { code: "ENODATA" }))
  vi.mocked(resolve6).mockRejectedValue(new Error("timeout"))
  vi.mocked(resolveCname).mockResolvedValue(["edge.example.org"])
  expect(await nodeDns.resolve("example.org", "TXT")).toEqual(["token1"])
  expect(await nodeDns.resolve("example.org", "CNAME")).toEqual(["edge.example.org"])
  expect(await nodeDns.resolve("example.org", "A")).toEqual([])
  await expect(nodeDns.resolve("example.org", "AAAA")).rejects.toThrow("timeout")
})
