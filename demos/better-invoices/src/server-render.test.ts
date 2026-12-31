// What the server sends before the browser has run anything, for whoever asks.
import { createRequestHandler, defaultRenderHandler } from "@tanstack/react-router/ssr/server"
import { beforeEach, expect, it, vi } from "vite-plus/test"
import { visitorOf } from "../test/steps"
import { currentVisitor, setVisitor, signInEveryone, type Someone } from "../test/visitor"
import "../test/workspace"
import { getRouter } from "./router"

// The router writes a page's data out for the browser, which it only does with the computer's own dates. So the clock runs
// here, and everyone signs in at the time it says.
beforeEach(async () => {
  vi.useRealTimers()
  await signInEveryone()
})

/** Asks the server for a page as someone. */
async function ask(address: string, who: Someone) {
  setVisitor(who)
  const serve = createRequestHandler({ createRouter: getRouter, request: currentVisitor().request(address) })
  const response = await serve(defaultRenderHandler)
  // Leaves out what's written for the browser's own code.
  const page = (await response.text()).replace(/<script[\s\S]*?<\/script>/g, "")
  const words = page.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ")
  return { status: response.status, location: response.headers.get("location"), words }
}

it("has the invoice, its approval and its comments in the page already", async () => {
  const { status, words } = await ask("/invoices/inv-1014", "ada")

  expect(status).toBe(200)
  expect(words).toContain("Alan Turing needs your approval")
  expect(words).toContain("Billed from the signed quote:")
})

it("keeps the team's comments out of a visitor's page", async () => {
  const { words } = await ask("/invoices/inv-1005", await visitorOf("inv-1005", "view"))

  expect(words).toContain("INV-1005")
  expect(words).not.toContain("The quote has 10 product photos")
  expect((await ask("/invoices/inv-1005", "alan")).words).toContain("The quote has 10 product photos")
})

it("sends someone who isn't signed in to the sign-in page", async () => {
  const { status, location } = await ask("/invoices/inv-1014", null)

  expect(status).toBe(307)
  expect(new URL(location!, "https://better-invoices.localhost").pathname).toBe("/sign-in")
})

it("answers that a page isn't there with a 404", async () => {
  expect((await ask("/nowhere", "ada")).status).toBe(404)
  expect((await ask("/invoices/inv-9999", "ada")).status).toBe(404)
})
