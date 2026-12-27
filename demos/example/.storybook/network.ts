/// <reference types="msw/vite/client" />
import { createApiMock } from "@buildkitgg/api-mocker"
import { http, type HttpResponseResolver } from "msw/http"
import { network } from "virtual:msw"
import { answer } from "../test/network"
import { site } from "../test/visitor"
import { BrowserResponse } from "./allHeaders"

/** Answers some of a story's requests in the server's place, such as one that fails. The next story starts without it. */
export const api = createApiMock(network)

const hosts = [location.host, site.host].map((host) => host.replaceAll(".", "\\."))

/** The addresses that the app's server answers itself. Better Auth's client asks the app's own site, wherever it runs. */
const ofServer = new RegExp(`^https?://(?:${hosts.join("|")})/(?:api/(?:apps|auth)|s)/`)

/** Passes a page's request on to the app's server, from the browser of whoever is looking. */
const passOn: HttpResponseResolver = async ({ request }) => {
  const { pathname, search } = new URL(request.url)
  const { method, headers } = request
  const body = ["GET", "HEAD"].includes(method) ? null : await request.arrayBuffer()
  try {
    const given = await answer(`${pathname}${search}`, { method, headers, body })
    const { status, statusText } = given
    return new BrowserResponse(given.body, { status, statusText, headers: given.headers })
  } catch {
    return BrowserResponse.error()
  }
}

/** Connects pages to the app's server. Everything else is Storybook's own. */
export async function connectServer(): Promise<void> {
  network.configure({
    context: { quiet: true },
    onUnhandledFrame: "bypass",
    handlers: [http.all(ofServer, passOn)]
  })
  await network.enable()
}
