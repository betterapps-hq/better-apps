import { createWebSocket } from "../test/workers/sockets"

const BrowserSocket = globalThis.WebSocket

/** The addresses that the site answers itself. */
export const ofSite = new RegExp(
  `^[a-z]+://(?:pages\\.localhost|${location.host.replaceAll(".", "\\.")})/(?:api/(?:apps|auth)|rooms|s)/`
)

const SiteSocket = createWebSocket(async (request) => {
  const { answer } = await import("../test/site")
  return answer(request)
})

/** The site's `WebSocket`, a browser's and a Worker's in one. Storybook's own addresses still get the browser's. */
export const StorySocket = new Proxy(SiteSocket, {
  construct: (_, [url, protocols]: [string | URL, string | string[] | undefined]) =>
    ofSite.test(String(url)) ? new SiteSocket(url, protocols) : new BrowserSocket(url, protocols)
}) as unknown as typeof WebSocket
