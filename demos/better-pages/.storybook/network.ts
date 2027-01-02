/// <reference types="msw/vite/client" />
import { createApiMock } from "@buildkitgg/api-mocker"
import { http, type HttpResponseResolver } from "msw"
import { network } from "virtual:msw"
import { windowOf } from "../test/window"
import { BrowserResponse } from "./allHeaders"

const ofSite = new RegExp(
  `^[a-z]+://(?:pages\\.localhost|${location.host.replaceAll(".", "\\.")})/(?:api/(?:apps|auth)|s)/`
)

/** Answers some of a story's requests in the site's place, such as one that fails. The next story starts without it. */
export const api = createApiMock(network)

/** Answers a page the way the site does whoever's browser it's in. */
const answerPage: HttpResponseResolver = async ({ request }) => {
  const { pathname, search } = new URL(request.url)
  const { method, headers } = request
  const body = ["GET", "HEAD"].includes(method) ? null : await request.arrayBuffer()
  try {
    const given = await windowOf().browser.fetch(`${pathname}${search}`, { method, headers, body })
    const { status, statusText } = given
    return new BrowserResponse(given.body, { status, statusText, headers: given.headers })
  } catch {
    return BrowserResponse.error()
  }
}

/** Connects pages to the site. Everything else is Storybook's own. */
export async function connectSite(): Promise<void> {
  // It would print each request with all that it has.
  network.configure({ context: { quiet: true }, onUnhandledFrame: "bypass", handlers: [http.all(ofSite, answerPage)] })
  await network.enable()
}
