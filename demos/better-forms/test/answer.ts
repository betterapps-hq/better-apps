import { getRouter } from "../src/router"
import { currentBrowser, keepCookies, requestHeaders } from "./browser"

interface RouteRequest {
  request: Request
  params: Record<string, string>
  /** Answers with the page at the address instead. */
  next: () => Response
}

type RouteHandler = (args: RouteRequest) => Promise<Response>

/** What the site answers a request with, from the app's own routes. */
export async function answer(address: string | URL | Request, init?: RequestInit): Promise<Response> {
  const browser = currentBrowser()
  const request = new Request(address instanceof Request ? address : new URL(address, browser.origin), init)
  const first = await browser.answerFirst?.(request)
  if (first) {
    return first
  }
  for (const [name, value] of Object.entries(requestHeaders())) {
    request.headers.set(name, value)
  }
  const { pathname } = new URL(request.url)
  const [, params, route] = getRouter().getMatchedRoutes(pathname)
  const handlers = route?.options.server?.handlers as Record<string, RouteHandler> | undefined
  const handle = handlers?.[request.method] ?? handlers?.["ANY"]
  if (!handle) {
    throw new Error(`Nothing answers ${request.method} ${pathname}.`)
  }
  const next = () => new Response("A page", { status: browser.status ?? 200 })
  const response = await handle({ request, params, next })
  keepCookies(response)
  return response
}
