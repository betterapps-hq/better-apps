// What the browser makes of a page that the server has rendered already.
import { runInThisContext } from "node:vm"
import { RouterProvider } from "@tanstack/react-router"
import { hydrate } from "@tanstack/react-router/ssr/client"
import { createRequestHandler, defaultRenderHandler } from "@tanstack/react-router/ssr/server"
import { render, screen } from "@testing-library/react"
import { expect, it, vi } from "vite-plus/test"
import { hold } from "../test/network"
import { currentVisitor, setVisitor, signInEveryone } from "../test/visitor"
import "../test/workspace"
import { getRouter } from "./router"

/** Runs what the server wrote into its page for the browser, which carries what the page was loaded with. */
function runScripts(page: string) {
  const current = vi.spyOn(document, "currentScript", "get")
  for (const script of new DOMParser().parseFromString(page, "text/html").querySelectorAll("script")) {
    current.mockReturnValue(script)
    // happy-dom doesn't run scripts itself.
    runInThisContext(script.textContent)
  }
  current.mockRestore()
}

it("shows the approval and the comments at once, without asking for them again", async () => {
  // The router only writes dates out with the computer's own, so the clock runs here.
  vi.useRealTimers()
  await signInEveryone()
  setVisitor("ada")
  const address = "/invoices/inv-1014"
  const serve = createRequestHandler({ createRouter: getRouter, request: currentVisitor().request(address) })
  const page = await (await serve(defaultRenderHandler)).text()
  // The sidebar's count is the only other thing that it asks approvals for.
  const requests = hold("GET", /\/api\/apps\/(?:comments|workflows\/(?:runs|subjects))\//)

  window.history.pushState({}, "", address)
  runScripts(page)
  const router = getRouter()
  await hydrate(router)
  render(<RouterProvider router={router} />, { container: document as never, baseElement: document as never })

  expect(await screen.findByRole("heading", { name: "Alan Turing needs your approval" })).toBeDefined()
  expect(screen.getByText(/^Billed from the signed quote:/)).toBeDefined()
  expect(requests.count).toBe(0)
})
