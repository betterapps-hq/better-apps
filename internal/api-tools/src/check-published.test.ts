import { describe, expect, it, vi } from "vite-plus/test"
import { checkPublished } from "./check-published.ts"

describe("first npm releases", () => {
  it("checks scoped and unscoped packages without sending private workspace names to npm", async () => {
    const request = vi.fn<typeof fetch>(async () => Response.json({ versions: { "0.1.0": {} } }))
    await checkPublished([{ name: "example" }, { name: "@org/core" }, { name: "local", private: true }], request)
    expect(request.mock.calls.map(([url]) => url)).toEqual([
      "https://registry.npmjs.org/example",
      "https://registry.npmjs.org/%40org%2Fcore"
    ])
  })

  it("reports all missing packages together, including placeholders awaiting a first release", async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(Response.json({ versions: { "0.0.0-stage": {} } }))
    await expect(checkPublished([{ name: "@org/core" }, { name: "@org/adapter" }], request)).rejects.toThrow(
      /@org\/core.*@org\/adapter.*docs\/releases.md/s
    )
  })

  it("identifies a registry outage without suggesting a first publish", async () => {
    const request = async () => new Response(null, { status: 503 })
    await expect(checkPublished([{ name: "example" }], request)).rejects.toThrow(/example.*503/)
  })
})
