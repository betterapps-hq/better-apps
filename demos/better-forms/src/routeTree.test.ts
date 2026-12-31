import { expect, it, vi } from "vite-plus/test"
import { routeTree } from "./routeTree.gen"

// These start before the import above, and each test starts with none of what they counted.
const spies = vi.hoisted(() => [vi.spyOn(crypto, "randomUUID"), vi.spyOn(crypto, "getRandomValues")])
const madeWhileLoading = spies.map(({ mock }) => mock.calls.length)

it("makes nothing random while its files load, which Cloudflare refuses outside a request", () => {
  expect(routeTree.children).toBeDefined()
  expect(madeWhileLoading).toEqual([0, 0])
})
