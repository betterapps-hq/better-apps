import { expect, it } from "vite-plus/test"
import { startInstance } from "./start"

const site = "https://better-invoices.localhost"

/** What the app says to a request before anything answers it, or "through" when it lets it through. */
async function meet(handlerType: "serverFn" | "router", headers: Record<string, string>) {
  const { requestMiddleware } = await startInstance.getOptions()
  const next = async () => "through"
  const args = { request: new Request(`${site}/_serverFn/x`, { headers }), pathname: "/_serverFn/x", handlerType, next }
  const answer: unknown = await requestMiddleware?.[0].options.server?.(args as never)
  return answer instanceof Response ? answer.status : answer
}

it("lets the app's own pages call server functions", async () => {
  expect(await meet("serverFn", { "sec-fetch-site": "same-origin", origin: site })).toBe("through")
})

it("refuses a server function called from another site", async () => {
  expect(await meet("serverFn", { "sec-fetch-site": "cross-site", origin: "https://evil.example" })).toBe(403)
})

it("lets another site link to a page", async () => {
  expect(await meet("router", { "sec-fetch-site": "cross-site" })).toBe("through")
})
